/** Makes the app icons in public/icons from the Pursuit mark: `npx tsx scripts/make-icons.mts`. */
import sharp from "sharp";
const out = "public/icons";
// The sidebar's Pursuit mark (two chevrons) in white on the brand teal. `pad` is the share of the side left around the glyph.
const svg = (size: number, { round, pad }: { round: boolean; pad: number }) => {
  const g = size * (1 - 2 * pad), o = size * pad, s = g / 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${round ? size * 0.22 : 0}" fill="#0f766e"/>
  <g transform="translate(${o} ${o}) scale(${s})" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 6l9 6-9 6"/><path d="M12 6l9 6-9 6"/></g></svg>`;
};
const make = (name: string, size: number, o: { round: boolean; pad: number }) => sharp(Buffer.from(svg(size, o))).png({ compressionLevel: 9 }).toFile(`${out}/${name}`);
await make("icon-192.png", 192, { round: true, pad: 0.2 });
await make("icon-512.png", 512, { round: true, pad: 0.2 });
await make("maskable-512.png", 512, { round: false, pad: 0.27 }); // glyph inside the 80% safe circle
await make("apple-touch-icon.png", 180, { round: false, pad: 0.2 }); // iOS rounds the corners itself
console.log("ok");
