import { describe, expect, it } from "vitest";
import { auth } from "@/server/auth/auth";

const post = (path: string, body: unknown, ip: string) =>
  auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip, origin: "http://localhost:3000" },
      body: JSON.stringify(body),
    }),
  );

describe("sign-in is rate limited", () => {
  it("the sixth attempt within a minute from one address gets 429", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await post("/sign-in/email", { email: "nobody@example.test", password: "wrong-password-1" }, "203.0.113.7");
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(5)).toEqual([429, 429]);
    // another address is not affected
    expect((await post("/sign-in/email", { email: "nobody@example.test", password: "wrong-password-1" }, "203.0.113.8")).status).toBe(401);
  });
});
