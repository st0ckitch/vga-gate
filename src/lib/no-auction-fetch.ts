import { isAuctionHost } from "./auction-links";

/**
 * Runtime guard for rule 1: the server refuses to send any request to an auction site.
 * Installed once at server start (src/instrumentation.ts).
 */
export function installAuctionFetchGuard() {
  const g = globalThis as unknown as { __auctionGuard?: boolean };
  if (g.__auctionGuard) return;
  g.__auctionGuard = true;
  const original = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      /* relative URL: not an auction site */
    }
    if (host && isAuctionHost(host)) {
      return Promise.reject(new Error("Blocked: this app never sends requests to auction sites"));
    }
    return original(input, init);
  };
}
