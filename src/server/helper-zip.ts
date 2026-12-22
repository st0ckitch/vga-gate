import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { zip } from "@/lib/zip";

export const HELPER_FILES = ["manifest.json", "config.js", "parse.js", "popup.html", "popup.js", "options.html", "options.js", "README.md"];

/** The browser helper as a zip, with the address of this Auction Desk already filled in. Holds no secret and no login. */
export async function helperZip(appUrl: string): Promise<Buffer> {
  const files = await Promise.all(
    HELPER_FILES.map(async (f) => ({
      name: `auction-desk-helper/${f}`,
      data: f === "config.js" ? Buffer.from(`globalThis.DEFAULT_APP = ${JSON.stringify(appUrl)};\n`) : await readFile(join(process.cwd(), "extension", f)),
    })),
  );
  return zip(files);
}
