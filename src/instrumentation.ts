export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installAuctionFetchGuard } = await import("./lib/no-auction-fetch");
    installAuctionFetchGuard();
  }
}
