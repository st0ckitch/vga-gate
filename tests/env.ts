import "dotenv/config";

/** Tests always use their own database, whatever .env points at. */
const swapDb = (url: string, name: string) => {
  const u = new URL(url);
  u.pathname = "/" + name;
  return u.toString();
};

export const TEST_DB = "auction_test";
export const testAppUrl = swapDb(process.env.DATABASE_URL!, TEST_DB);
export const testMigrateUrl = swapDb(process.env.DATABASE_MIGRATE_URL!, TEST_DB);
