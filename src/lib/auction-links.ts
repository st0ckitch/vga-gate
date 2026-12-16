/**
 * The ONLY file allowed to mention an auction domain (see tests/guard/no-auction-requests.test.ts).
 * It builds plain links for a person to click. Nothing here, or anywhere else, sends a request to these hosts.
 */
export const AUCTION_HOSTS = ["copart.com", "iaai.com", "iaai.ca", "manheim.com"] as const;

export function isAuctionHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return AUCTION_HOSTS.some((d) => h === d || h.endsWith("." + d));
}
