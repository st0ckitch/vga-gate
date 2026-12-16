/** The background worker as its own process (Railway "worker" service): pnpm worker */
import "dotenv/config";

async function main() {
  const { startWorker } = await import("../src/server/jobs");
  await startWorker();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
