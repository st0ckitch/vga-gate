import { testAppUrl, testMigrateUrl } from "./env";

process.env.DATABASE_URL = testAppUrl;
process.env.DATABASE_MIGRATE_URL = testMigrateUrl;
process.env.BETTER_AUTH_URL = "http://localhost:3000";
