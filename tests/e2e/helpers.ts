import { expect, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { e2eAppUrl } from "../../playwright.config";

export const OWNER = { email: "owner@example.test", name: "Olga Owner", password: "owner-password-123" };
export const PASSWORD = "a-long-test-password";

/** Authenticator secrets collected while the tests run, by email. Kept in a file so every spec file can sign in. */
const SECRETS_FILE = join(process.cwd(), "var", "e2e-secrets.json");
const readSecrets = (): Record<string, string> => (existsSync(SECRETS_FILE) ? JSON.parse(readFileSync(SECRETS_FILE, "utf8")) : {});
export const secrets = {
  get: (email: string): string | undefined => readSecrets()[email],
  set(email: string, secret: string) {
    mkdirSync(join(process.cwd(), "var"), { recursive: true });
    writeFileSync(SECRETS_FILE, JSON.stringify({ ...readSecrets(), [email]: secret }));
  },
};

export const code = (secret: string) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30 }).generate();

export async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: e2eAppUrl });
  await c.connect();
  try {
    return (await c.query<T>(sql, params)).rows;
  } finally {
    await c.end();
  }
}

/** The invitation link from the newest email to this address (emails land in the outbox table). */
export async function inviteLink(email: string): Promise<string> {
  const rows = await query<{ body: string }>("select body from outbox where to_email = $1 order by created_at desc limit 1", [email]);
  const m = rows[0]?.body.match(/http:\/\/localhost:\d+(\/invite\/\S+)/);
  if (!m) throw new Error("no invitation email for " + email);
  return m[1]!;
}

export const userId = async (email: string) => (await query<{ id: string }>('select id from "user" where email = $1', [email]))[0]!.id;

export async function signOut(page: Page) {
  await page.context().clearCookies();
}

/** Email and password, then either the authenticator code or the forced setup. */
export async function signIn(page: Page, email: string, password: string) {
  await signOut(page);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  const secret = secrets.get(email);
  if (secret) {
    await expect(page).toHaveURL(/\/two-factor$/);
    await page.getByLabel("Code").fill(code(secret));
    await page.getByRole("button", { name: "Verify" }).click();
  }
  await page.waitForURL(/\/(dashboard|two-factor\/setup)/);
}

/** Runs the authenticator setup the app forces on staff. */
export async function setUpTwoFactor(page: Page, email: string, password: string) {
  await expect(page).toHaveURL(/\/two-factor\/setup/);
  await page.getByLabel(/Confirm your password/).fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  const secret = (await page.getByTestId("totp-secret").textContent())!.trim();
  expect(secret.length).toBeGreaterThan(10);
  secrets.set(email, secret);
  await page.getByLabel(/Enter the code/).fill(code(secret));
  await page.getByRole("button", { name: "Verify" }).click();
  await page.waitForURL(/\/dashboard/);
}

export async function acceptInvite(page: Page, email: string, password = PASSWORD) {
  await signOut(page);
  await page.goto(await inviteLink(email));
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Repeat password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/sign-in\?created=1/);
}

export const menu = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link").allTextContents();
