/**
 * Rule 1: no code may send a request to an auction site.
 *
 * Static check: an auction domain may appear in exactly one source file, src/lib/auction-links.ts,
 * which only builds links for a person to click. Any other mention fails the build, so nobody can
 * add a fetch, a crawler or a headless browser pointed at an auction without touching this test.
 * Runtime check: the server-side fetch guard rejects those hosts.
 *
 * Do not weaken this test.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { AUCTION_HOSTS, isAuctionHost } from "@/lib/auction-links";
import { installAuctionFetchGuard } from "@/lib/no-auction-fetch";

const ROOT = join(__dirname, "..", "..");
const SCAN_DIRS = ["src", "scripts", "tests", "extension", "messages"];
const SCAN_FILES = ["next.config.ts", "package.json", "playwright.config.ts", "docker-compose.yml", "Dockerfile"];
const ALLOWED = new Set(["src/lib/auction-links.ts", "tests/guard/no-auction-requests.test.ts"]);
// brand names without a TLD are fine ("Copart" as a label); a host name is not
const PATTERN = /\b(copart|iaai|manheim|encar|auctiongate)\s*\.\s*(com|ca|net|org|io|co\.kr)\b/i;
// tools that exist to drive a browser or get round blocking have no place outside tests/e2e
const BANNED_IMPORTS = /from\s+["'](puppeteer|puppeteer-core|playwright-extra|selenium-webdriver|cheerio|jsdom|2captcha|proxy-chain|https-proxy-agent|socks-proxy-agent)[^"']*["']/;

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === "node_modules" || name === ".next") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|mjs|cjs|json|html|yml|yaml)$/.test(name)) out.push(p);
  }
  return out;
}

const files = [...SCAN_DIRS.flatMap((d) => walk(join(ROOT, d))), ...SCAN_FILES.map((f) => join(ROOT, f)).filter((f) => existsSync(f))];

describe("no requests to auction sites", () => {
  it("scans a sensible number of files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("auction domains appear only in the link builder", () => {
    const hits: string[] = [];
    for (const f of files) {
      const rel = relative(ROOT, f);
      if (ALLOWED.has(rel)) continue;
      let text: string;
      try {
        text = readFileSync(f, "utf8");
      } catch {
        continue;
      }
      text.split("\n").forEach((line, i) => {
        if (PATTERN.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it("no scraping or ban-evasion libraries are imported", () => {
    const hits: string[] = [];
    for (const f of files) {
      const rel = relative(ROOT, f);
      if (ALLOWED.has(rel)) continue;
      const text = readFileSync(f, "utf8");
      if (BANNED_IMPORTS.test(text)) hits.push(rel);
    }
    expect(hits).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /puppeteer|selenium|cheerio|jsdom|captcha|proxy-agent|proxy-chain|playwright-extra|stealth/.test(d))).toEqual([]);
  });

  it("Playwright is used only by the end-to-end tests of our own app", () => {
    const hits = files
      .map((f) => relative(ROOT, f))
      .filter((rel) => !rel.startsWith("tests/e2e/") && rel !== "playwright.config.ts" && !ALLOWED.has(rel))
      .filter((rel) => /from\s+["'](@playwright\/test|playwright)["']/.test(readFileSync(join(ROOT, rel), "utf8")));
    expect(hits).toEqual([]);
  });

  it("the link builder itself makes no requests", () => {
    const text = readFileSync(join(ROOT, "src/lib/auction-links.ts"), "utf8");
    expect(text).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|axios|node:https?|undici|WebSocket/);
  });

  it("recognises auction hosts and their subdomains", () => {
    for (const h of AUCTION_HOSTS) {
      expect(isAuctionHost(h)).toBe(true);
      expect(isAuctionHost("www." + h)).toBe(true);
      expect(isAuctionHost(h + ".")).toBe(true); // a fully qualified name with a trailing dot is the same host
      expect(isAuctionHost(h.toUpperCase())).toBe(true);
    }
    expect(isAuctionHost("vpic.nhtsa.dot.gov")).toBe(false);
    expect(isAuctionHost("not" + AUCTION_HOSTS[0])).toBe(false);
  });

  it("the server fetch guard blocks auction hosts", async () => {
    installAuctionFetchGuard();
    for (const h of AUCTION_HOSTS) {
      await expect(fetch(`https://www.${h}/`)).rejects.toThrow(/never sends requests to auction sites/);
    }
  });
});

// Changed on the owner's decision of 22 December 2026 (rule 1 withdrawn): the helper may read the page a person
// has open, when they click. Everything else it was forbidden stays forbidden, and more is checked than before.
describe("browser helper (5.13)", () => {
  const dir = join(ROOT, "extension");
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  it("asks only for the tab that was clicked on (and storage for its own setting): no host permissions, no content scripts", () => {
    expect([...manifest.permissions].sort()).toEqual(["activeTab", "scripting", "storage"]);
    for (const key of ["host_permissions", "optional_host_permissions", "content_scripts", "background", "web_accessible_resources", "externally_connectable", "optional_permissions"]) expect(manifest[key], key).toBeUndefined();
  });
  it("sends no requests, touches no login, and presses nothing on the page", () => {
    const scripts = readdirSync(dir).filter((f) => f.endsWith(".js"));
    expect(scripts.sort()).toEqual(["config.js", "options.js", "parse.js", "popup.js"]);
    for (const f of scripts) {
      const code = readFileSync(join(dir, f), "utf8").replace(/^\s*\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|chrome\.webRequest|chrome\.cookies|document\.cookie|localStorage|sessionStorage|chrome\.debugger|sendMessage|password|\.click\s*\(|\.submit\s*\(|dispatchEvent|innerHTML|setInterval|chrome\.alarms/i);
    }
  });
  it("the only code run inside a page reads its title and visible text", () => {
    const popup = readFileSync(join(dir, "popup.js"), "utf8");
    expect(popup.match(/executeScript/g)).toHaveLength(1);
    expect(popup).toContain("func: () => ({ title: document.title, text: document.body.innerText.slice(0, 100000) }) })");
  });
});
