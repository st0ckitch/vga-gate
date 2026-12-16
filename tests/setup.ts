import { testAppUrl, testMigrateUrl } from "./env";

process.env.DATABASE_URL = testAppUrl;
process.env.DATABASE_MIGRATE_URL = testMigrateUrl;
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.UPLOAD_DIR = new URL("../var/test-uploads", import.meta.url).pathname;
