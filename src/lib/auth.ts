import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { sha256 } from "@/lib/tokens";
import { actionEmail, emailEnabled, sendEmail } from "@/lib/email";

type Hooked = { request?: Request; headers?: Headers } | null;
const headerOf = (ctx: Hooked, name: string) => (ctx?.request?.headers ?? ctx?.headers)?.get(name) ?? null;

export async function findInvite(email: string, token: string | null) {
  if (!token) return null;
  const [inv] = await db.select().from(schema.invite)
    .where(and(
      eq(schema.invite.tokenHash, sha256(token)),
      eq(sql`lower(${schema.invite.email})`, email.toLowerCase()),
      isNull(schema.invite.acceptedAt), isNull(schema.invite.revokedAt),
      gt(schema.invite.expiresAt, new Date()),
    )).limit(1);
  return inv ?? null;
}

const isOwner = (email: string) => {
  const owner = process.env.OWNER_EMAIL?.trim().toLowerCase();
  return Boolean(owner) && email.toLowerCase() === owner;
};

const googleCreds = () => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim(), clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
};

/**
 * Public sign-up.
 *  - Every new user gets a personal workspace and is its admin. Onboarding (/onboarding) names it and picks a mode.
 *  - Signing up with a valid invitation token (x-invite-token header) joins the inviting workspace instead.
 *  - The user whose email equals OWNER_EMAIL becomes platform admin (sees /admin) once that address is verified (email link or
 *    Google). Without an email provider, the first admin is set at /admin-claim with OWNER_CLAIM_SECRET (lib/ownerclaim.ts).
 *  - A user disabled by a platform admin cannot start a session.
 *  - When email is configured (RESEND_API_KEY + EMAIL_FROM) the address must be verified before signing in.
 * Email and Google can be switched on at /admin while the server runs (lib/platform-config.ts), so the instance is rebuilt
 * whenever those settings change. Call loadPlatformConfig() before getAuth() so the latest values are in process.env.
 */
function buildAuth(email: boolean, google: { clientId: string; clientSecret: string } | null) {
  return betterAuth({
    appName: "Pursuit",
    database: drizzleAdapter(db, { provider: "pg", schema }),
    user: {
      additionalFields: {
        platformRole: { type: "string", required: false, defaultValue: "user", input: false },
        disabledAt: { type: "date", required: false, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      requireEmailVerification: email,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        const m = actionEmail("Reset your Pursuit password", "Someone asked to reset the password for this account. The link works for one hour.", "Choose a new password", url);
        await sendEmail(user.email, "Reset your Pursuit password", m.text, m.html);
      },
    },
    emailVerification: {
      sendOnSignUp: email,
      sendOnSignIn: email,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60 * 24,
      sendVerificationEmail: async ({ user, url }) => {
        const m = actionEmail("Confirm your email", "Confirm this address to finish creating your Pursuit account.", "Confirm email", url);
        await sendEmail(user.email, "Confirm your email for Pursuit", m.text, m.html);
      },
    },
    socialProviders: google ? { google } : undefined,
    account: { accountLinking: { enabled: true, trustedProviders: ["google"] } },
    // Rate limits key on the client address. Without the host's own header (see next.config.ts) Better Auth reads only a single-value
    // x-forwarded-for, and when that is missing every visitor would share one bucket.
    advanced: process.env.AUTH_IP_HEADER ? { ipAddress: { ipAddressHeaders: [process.env.AUTH_IP_HEADER] } } : undefined,
    rateLimit: {
      enabled: process.env.NODE_ENV === "production" || process.env.AUTH_RATE_LIMIT === "1",
      window: 60,
      max: 60,
      // Serverless hosts run many short-lived instances; memory counters would reset per instance, so keep them in Postgres.
      storage: "database",
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 300, max: 3 },
      },
    },
    plugins: [nextCookies()],
    databaseHooks: {
      user: {
        create: {
          // Platform admin only for a proven owner address: anyone can type OWNER_EMAIL into the sign-up form.
          before: async (u) => ({ data: { ...u, platformRole: isOwner(u.email) && u.emailVerified ? "admin" : "user" } }),
          after: async (u, ctx) => {
            const inv = await findInvite(u.email, headerOf(ctx as Hooked, "x-invite-token"));
            await dbTx.transaction(async (tx) => {
              if (inv) {
                const [claimed] = await tx.update(schema.invite).set({ acceptedAt: new Date() })
                  .where(and(eq(schema.invite.id, inv.id), isNull(schema.invite.acceptedAt))).returning();
                if (claimed) {
                  await tx.insert(schema.workspaceMember).values({
                    workspaceId: inv.workspaceId, userId: u.id, role: inv.role, displayName: inv.displayName || u.name,
                  }).onConflictDoNothing();
                  return;
                }
              }
              const first = (u.name || u.email.split("@")[0]).split(" ")[0];
              const [w] = await tx.insert(schema.workspace).values({ name: `${first}'s workspace`, ownerUserId: u.id }).returning();
              await tx.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: u.id, role: "admin", displayName: u.name || first });
              await tx.insert(schema.auditLog).values({ workspaceId: w.id, actorId: u.id, action: "workspace.created", entity: "workspace", entityId: w.id });
            });
          },
        },
        update: {
          // The owner signed up before confirming the address: promote once the email is verified.
          after: async (u) => {
            if (u.emailVerified && isOwner(u.email) && (u as { platformRole?: string }).platformRole !== "admin") {
              await db.update(schema.user).set({ platformRole: "admin" }).where(eq(schema.user.id, u.id));
            }
          },
        },
      },
      session: {
        create: {
          before: async (s) => {
            const [u] = await db.select({ d: schema.user.disabledAt }).from(schema.user).where(eq(schema.user.id, s.userId));
            if (u?.d) throw new APIError("FORBIDDEN", { message: "This account is disabled. Contact support." });
          },
        },
      },
    },
  });
}

let built: { fp: string; auth: ReturnType<typeof buildAuth> } | null = null;

export function getAuth() {
  const email = emailEnabled(), google = googleCreds();
  const fp = JSON.stringify([email, google]);
  if (built?.fp !== fp) built = { fp, auth: buildAuth(email, google) };
  return built.auth;
}

export const googleEnabled = () => Boolean(googleCreds());
