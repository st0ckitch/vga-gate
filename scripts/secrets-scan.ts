/**
 * Scans the files git would commit for things that look like secrets.
 * Run before each commit: pnpm secrets:scan
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\n")
  .filter((f) => f && !/^(pnpm-lock\.yaml|drizzle\/meta\/)/.test(f) && !/\.(png|jpg|ico|woff2?|ttf|pdf)$/.test(f));

const RULES: [string, RegExp][] = [
  ["private key", /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/],
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["AWS key", /AKIA[0-9A-Z]{16}/],
  ["GitHub token", /gh[pousr]_[A-Za-z0-9]{30,}/],
  ["Telegram bot token", /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ["database URL with password", /postgres(ql)?:\/\/[^:\s"'`$]+:[^@\s"'`${}]{3,}@(?!localhost|127\.0\.0\.1|db[:/])/],
  ["value in .env.example", /$^/], // replaced below
];

const hits: string[] = [];
for (const f of files) {
  let text: string;
  try {
    text = readFileSync(f, "utf8");
  } catch {
    continue;
  }
  if (/(^|\/)\.env(\..*)?$/.test(f) && !f.endsWith(".env.example")) hits.push(`${f}: an env file must not be committed`);
  text.split("\n").forEach((line, i) => {
    for (const [name, re] of RULES.slice(0, -1)) if (re.test(line)) hits.push(`${f}:${i + 1}: ${name}`);
    if (f.endsWith(".env.example") && /^[A-Z0-9_]+=.+/.test(line)) hits.push(`${f}:${i + 1}: .env.example must have names without values`);
  });
}

if (hits.length) {
  console.error("Possible secrets found:\n" + hits.join("\n"));
  process.exit(1);
}
console.log(`secrets scan: ${files.length} files, nothing found`);
