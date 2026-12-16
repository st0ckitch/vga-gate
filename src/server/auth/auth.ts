import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "../db/client";
import * as schema from "../db/schema";
import { sendMail } from "../mail";

// Only for local Playwright runs. Ignored in production.
const relaxRateLimit = process.env.NODE_ENV !== "production" && process.env.AUTH_RATE_LIMIT === "relaxed";

export const auth = betterAuth({
  appName: "Auction Desk",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema }),
  advanced: { database: { generateId: () => randomUUID() } },
  emailAndPassword: {
    enabled: true,
    // Accounts are created only by accepting an invitation (src/server/services/invitations.ts).
    disableSignUp: true,
    minPasswordLength: 10,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendMail(user.email, "Reset your Auction Desk password", `Open this link to set a new password:\n\n${url}\n\nIf you did not ask for this, ignore this email.`);
    },
  },
  user: {
    additionalFields: {
      locale: { type: "string", required: false, defaultValue: "en", input: false },
      timeZone: { type: "string", required: false, defaultValue: "Asia/Tbilisi", input: false },
      status: { type: "string", required: false, defaultValue: "active", input: false },
      telegramChatId: { type: "string", required: false, input: false },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: relaxRateLimit ? 10_000 : 120,
    customRules: relaxRateLimit
      ? { "/sign-in/*": { window: 60, max: 10_000 }, "/two-factor/*": { window: 60, max: 10_000 } }
      : {
          "/sign-in/email": { window: 60, max: 5 },
          "/two-factor/verify-totp": { window: 60, max: 5 },
          "/two-factor/verify-backup-code": { window: 60, max: 5 },
          "/request-password-reset": { window: 300, max: 3 },
        },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const [u] = await db.select({ status: schema.user.status }).from(schema.user).where(eq(schema.user.id, session.userId));
          if (!u || u.status !== "active") {
            throw new APIError("FORBIDDEN", { message: "This account is disabled" });
          }
        },
      },
    },
  },
  plugins: [twoFactor({ issuer: "Auction Desk" }), nextCookies()],
});

export type Auth = typeof auth;
