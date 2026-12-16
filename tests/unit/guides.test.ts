import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(__dirname, "../../docs/guides");
const ROLES = ["owner", "manager", "bidder", "accountant", "client"];

describe("role guides", () => {
  for (const role of ROLES) {
    it(`${role}: one page in English and one in Georgian, with the same sections`, () => {
      const en = readFileSync(join(dir, `${role}.en.md`), "utf8");
      const ka = readFileSync(join(dir, `${role}.ka.md`), "utf8");
      // one page: about 500 words at most
      expect(en.split(/\s+/).length).toBeLessThan(520);
      expect(/[Ⴀ-ჿ]{4,}/.test(ka)).toBe(true);
      expect(/[Ⴀ-ჿ]/.test(en)).toBe(false);
      const headings = (s: string) => (s.match(/^#{1,2} /gm) ?? []).length;
      expect(headings(ka)).toBe(headings(en));
    });
  }
  it("the documents the README points at exist", () => {
    for (const f of ["TASK.md", "PLAN.md", "PROGRESS.md", "CLAUDE.md", "docs/KNOWN-GAPS.md", "docs/DEPLOY.md"]) expect(existsSync(join(__dirname, "../..", f)), f).toBe(true);
  });
});
