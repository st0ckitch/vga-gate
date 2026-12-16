import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, hintOf, maskWithHint } from "@/lib/crypto";
import { diff } from "@/server/audit/log";

describe("buyer number encryption", () => {
  it("round trip, and the ciphertext does not contain the number", () => {
    const enc = encryptSecret("123456");
    expect(enc).not.toContain("123456");
    expect(decryptSecret(enc)).toBe("123456");
  });
  it("same input gives different ciphertext each time", () => {
    expect(encryptSecret("123456")).not.toBe(encryptSecret("123456"));
  });
  it("a changed ciphertext is rejected", () => {
    const parts = encryptSecret("123456").split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
  it("masked display shows only the last two characters", () => {
    expect(maskWithHint(hintOf("123456"))).toBe("•••••56");
  });
});

describe("diff", () => {
  it("keeps only changed keys", () => {
    expect(diff({ a: 1, b: "x", c: null }, { a: 2, b: "x", c: null })).toEqual({ oldValues: { a: 1 }, newValues: { a: 2 }, changed: true });
    expect(diff({ a: [1, 2] }, { a: [1, 2] }).changed).toBe(false);
  });
});
