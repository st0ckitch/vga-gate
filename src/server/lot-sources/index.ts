/**
 * Every way a lot can enter the app goes through LotSource.
 *
 *   copart_member_file  a person uploads the spreadsheet Copart gives its members
 *   manual              a person types the lot in
 *   licensed_feed       DISABLED stub. It has no network code. It is written only after the
 *                       owner has a contract or written permission from the auction.
 *
 * There is deliberately no adapter that fetches anything from an auction site (rule 1).
 */
import type { LotSourceName } from "../db/schema";

export interface LotSource {
  readonly name: LotSourceName;
  readonly enabled: boolean;
  /** how the data gets in */
  readonly input: "file" | "form" | "feed";
}

export const copartMemberFile: LotSource = { name: "copart_member_file", enabled: true, input: "file" };
export const manual: LotSource = { name: "manual", enabled: true, input: "form" };

export const licensedFeed: LotSource & { pull(): never } = {
  name: "licensed_feed",
  enabled: false,
  input: "feed",
  pull() {
    throw new Error("licensed_feed is disabled: it needs a contract or written permission from the auction");
  },
};

export const LOT_SOURCE_ADAPTERS: Record<LotSourceName, LotSource> = {
  copart_member_file: copartMemberFile,
  manual,
  licensed_feed: licensedFeed,
};

export function requireEnabled(name: LotSourceName): LotSource {
  const s = LOT_SOURCE_ADAPTERS[name];
  if (!s.enabled) throw new Error(`${name} is disabled`);
  return s;
}
