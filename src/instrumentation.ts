export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installAuctionFetchGuard } = await import("./lib/no-auction-fetch");
    installAuctionFetchGuard();
    // In local work the web process also runs the background jobs. On Railway a separate worker does (WORKER_INLINE=0).
    if (process.env.WORKER_INLINE !== "0" && process.env.NEXT_PHASE !== "phase-production-build") {
      const { startWorker } = await import("./server/jobs");
      startWorker().catch((e) => console.error("worker failed to start:", e instanceof Error ? e.message : e));
    }
  }
}
