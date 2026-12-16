/**
 * The ONLY file allowed to mention an auction domain (see tests/guard/no-auction-requests.test.ts).
 * It builds plain links for a person to click. Nothing here, or anywhere else, sends a request to these hosts.
 */
export const AUCTION_HOSTS = ["copart.com", "iaai.com", "iaai.ca", "manheim.com"] as const;

export function isAuctionHost(hostname: string): boolean {
  // a fully qualified name may end with a dot ("example.com."): it is the same host
  const h = hostname.toLowerCase().replace(/\.+$/, "");
  return AUCTION_HOSTS.some((d) => h === d || h.endsWith("." + d));
}

/**
 * A plain link for a person to click. Copart lot pages are addressed by lot number.
 * For every other auction the link is the one a staff member typed in on the manual form.
 */
export function auctionLotUrl(l: { auction: string; lotNumber: string; link: string | null }): string | null {
  if (l.link && /^https:\/\//.test(l.link)) return l.link;
  if (l.auction === "copart_us" && /^\d{6,12}$/.test(l.lotNumber)) return `https://www.copart.com/lot/${l.lotNumber}/`;
  return null;
}

/**
 * Reads the lot out of an auction page ADDRESS (never the page itself). Used by the browser helper:
 * Copart addresses contain the lot number (/lot/12345678/), IAAI addresses contain the item ID.
 */
export function parseAuctionAddress(address: string): { auction: "copart" | "iaai"; lotNumber?: string; itemId?: string } | null {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (host === "copart.com" || host.endsWith(".copart.com")) {
    const m = /\/lot\/(\d{6,12})(?:\/|$)/.exec(u.pathname);
    return m ? { auction: "copart", lotNumber: m[1] } : null;
  }
  if (host === "iaai.com" || host.endsWith(".iaai.com") || host === "iaai.ca" || host.endsWith(".iaai.ca")) {
    const m = /\/(?:VehicleDetail|vehicledetail)\/(\d{5,12})/.exec(u.pathname) ?? /(\d{6,12})(?:~[A-Z]{2})?\/?$/.exec(u.pathname);
    return m ? { auction: "iaai", itemId: m[1] } : null;
  }
  return null;
}
