import "server-only";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";

/**
 * Fetches a public web page for the knowledge base. Only http(s) on the normal ports, and never an address inside a private
 * network (the server's own, a cloud metadata service, localhost). The check runs inside the connection's own DNS lookup, so
 * the address that is checked is the address that is connected to (no gap for DNS rebinding). Every redirect is checked the
 * same way. Small and quick: 2 MB, 10 s.
 */
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT = 10_000;

function privateV4(ip: string) {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || a >= 224 || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
}

/** An IPv6 address as eight 16-bit numbers, or null when it cannot be read. Handles "::" and a dotted IPv4 tail. */
function v6Words(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0];
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const p = v4[1].split(".").map(Number);
    if (p.some((n) => n > 255)) return null;
    s = s.slice(0, -v4[1].length) + `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const words = [...head, ...Array(fill).fill("0"), ...tail].map((h) => parseInt(h, 16));
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}
const v4Of = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/** True for any address that is not plainly public: private, loopback, link-local, multicast, and IPv4 hidden inside IPv6. */
export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) return privateV4(ip);
  const w = v6Words(ip);
  if (!w) return true; // unreadable: refuse
  const zeroHead = (n: number) => w.slice(0, n).every((x) => x === 0);
  if (zeroHead(8)) return true; // ::
  if (zeroHead(7) && w[7] === 1) return true; // ::1
  if (zeroHead(5) && w[5] === 0xffff) return privateV4(v4Of(w[6], w[7])); // ::ffff:a.b.c.d (mapped)
  if (zeroHead(6)) return privateV4(v4Of(w[6], w[7])); // ::a.b.c.d (compatible)
  if (w[0] === 0x64 && w[1] === 0xff9b) return privateV4(v4Of(w[6], w[7])); // NAT64
  if (w[0] === 0x2002) return privateV4(v4Of(w[1], w[2])); // 6to4
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((w[0] & 0xff00) === 0xff00) return true; // multicast
  if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // documentation
  return false;
}

/** The connection's DNS lookup: resolves, then refuses if any address is private. Literal IPs go through it as well. */
const guardedLookup: LookupFunction = (host, opts, cb) => {
  dnsLookup(host, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err, "", 4);
    const list = addrs as unknown as LookupAddress[];
    if (!list.length) return cb(Object.assign(new Error("That website could not be found."), { code: "ENOTFOUND" }), "", 4);
    if (list.some((a) => isPrivateIp(a.address))) return cb(Object.assign(new Error("That address is not a public website."), { code: "EPRIVATE" }), "", 4);
    if ((opts as { all?: boolean }).all) return (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    cb(null, list[0].address, list[0].family);
  });
};

function checkUrl(u: URL) {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Use an http or https address.");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("That address uses an unusual port.");
  if (u.username || u.password) throw new Error("Remove the user name and password from the address.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  // Node skips the lookup for literal IPs, so they are checked here.
  if (isIP(host) && isPrivateIp(host)) throw new Error("That address is not a public website.");
}

function get(u: URL): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = (u.protocol === "https:" ? httpsRequest : httpRequest)(u, {
      method: "GET", lookup: guardedLookup, timeout: TIMEOUT,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; PursuitBot/1.0)", Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5", "Accept-Encoding": "identity" },
    }, resolve);
    req.on("timeout", () => req.destroy(new Error("The website took too long to answer.")));
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "EPRIVATE" || e.code === "ENOTFOUND" ? new Error(e.message.startsWith("That") ? e.message : "That website could not be found.") : e));
    req.end();
  });
}

function readBody(res: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let n = 0;
    const timer = setTimeout(() => res.destroy(new Error("The website took too long to answer.")), TIMEOUT);
    res.on("data", (c: Buffer) => {
      const room = MAX_BYTES - n;
      if (room <= 0) return;
      chunks.push(c.subarray(0, room)); n += Math.min(c.length, room);
      if (n >= MAX_BYTES) res.destroy();
    });
    const done = () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString("utf8")); };
    res.on("end", done); res.on("close", done);
    res.on("error", (e) => { clearTimeout(timer); if (n) done(); else reject(e); });
  });
}

export async function safeFetchText(raw: string): Promise<{ url: string; type: string; body: string }> {
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { throw new Error("That is not a web address."); }
  for (let hop = 0; hop < 4; hop++) {
    checkUrl(u);
    const res = await get(u);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      u = new URL(res.headers.location, u);
      continue;
    }
    if (status < 200 || status >= 300) { res.resume(); throw new Error(`The website answered ${status}.`); }
    const type = String(res.headers["content-type"] ?? "");
    if (!/text\/|html|json|xml/i.test(type)) { res.destroy(); throw new Error("That address is not a web page. Upload the file instead."); }
    return { url: u.toString(), type, body: await readBody(res) };
  }
  throw new Error("That address redirects too many times.");
}
