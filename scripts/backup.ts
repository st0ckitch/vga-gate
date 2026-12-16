/** Makes one encrypted backup now: pnpm backup */
import "dotenv/config";

import("../src/server/backup")
  .then(({ dailyBackup }) => dailyBackup())
  .then((m) => console.log(m))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
