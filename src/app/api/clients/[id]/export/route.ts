import { download } from "@/server/api-helpers";
import { exportClientData } from "@/server/services/privacy";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return download(async (actor) => ({ bytes: Buffer.from(JSON.stringify(await exportClientData(actor, id), null, 2)), type: "application/json", name: `client-data-${id}.json` }));
}
