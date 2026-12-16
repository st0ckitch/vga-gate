import { NextResponse } from "next/server";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type { ApiScope } from "@/server/db/schema";
import { openapi } from "@/server/openapi";
import type { Actor } from "@/server/policy";
import { authenticateApiKey } from "@/server/services/api-keys";
import { createBidRequest, getBid, LimitError, listBids, submitBidRequest } from "@/server/services/bids";
import { getInvoice, listInvoices } from "@/server/services/invoices";
import { getLot, readFilters, searchLots } from "@/server/services/lots";
import { getPurchase, listPurchases } from "@/server/services/purchases";
import { getSettings } from "@/server/services/settings";
import { listUsers } from "@/server/services/users";

export const runtime = "nodejs";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
const error = (status: number, code: string, extra: object = {}) => json({ error: { code, ...extra } }, status);

type Ctx = { actor: Actor; url: URL; req: Request; id: string };
type Route = { method: "GET" | "POST"; pattern: RegExp; scope: ApiScope; run: (c: Ctx) => Promise<unknown> };

/**
 * Every handler calls the same service the screens call, as the user the key acts as.
 * So the policy layer and the client-safe views apply here exactly as they do on screen.
 */
const ROUTES: Route[] = [
  { method: "GET", pattern: /^users$/, scope: "users:read", run: async ({ actor }) => ({ data: await listUsers(actor) }) },
  {
    method: "GET",
    pattern: /^lots$/,
    scope: "lots:read",
    run: async ({ actor, url }) => {
      const r = await searchLots(actor, readFilters(Object.fromEntries(url.searchParams)), url.searchParams.get("after") ?? undefined);
      return { data: r.rows, next: r.next };
    },
  },
  { method: "GET", pattern: /^lots\/([^/]+)$/, scope: "lots:read", run: async ({ actor, id }) => ({ data: (await getLot(actor, id)).lot }) },
  { method: "GET", pattern: /^bid-requests$/, scope: "bids:read", run: async ({ actor }) => ({ data: await listBids(actor, "mine") }) },
  {
    method: "POST",
    pattern: /^bid-requests$/,
    scope: "bids:write",
    // Creates a REQUEST. There is no route, here or anywhere, that places a bid at an auction.
    run: async ({ actor, req }) => {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== "object") throw new AppError("invalid", { field: "body" });
      const id = await createBidRequest(actor, { lotId: body.lotId, maxAmount: String(body.maxAmount ?? ""), bidType: body.bidType, clientId: body.clientId ?? "", note: body.note ?? "" });
      await submitBidRequest(actor, id);
      return { data: (await getBid(actor, id)).bid };
    },
  },
  { method: "GET", pattern: /^bid-requests\/([^/]+)$/, scope: "bids:read", run: async ({ actor, id }) => ({ data: (await getBid(actor, id)).bid }) },
  { method: "GET", pattern: /^purchases$/, scope: "purchases:read", run: async ({ actor }) => ({ data: await listPurchases(actor) }) },
  { method: "GET", pattern: /^purchases\/([^/]+)$/, scope: "purchases:read", run: async ({ actor, id }) => ({ data: (await getPurchase(actor, id)).purchase }) },
  { method: "GET", pattern: /^invoices$/, scope: "invoices:read", run: async ({ actor }) => ({ data: await listInvoices(actor) }) },
  { method: "GET", pattern: /^invoices\/([^/]+)$/, scope: "invoices:read", run: async ({ actor, id }) => ({ data: await getInvoice(actor, id) }) },
];

async function handle(req: Request, path: string[]) {
  if (!(await getSettings()).featureApi) return error(404, "not_found");
  const p = path.join("/");
  if (req.method === "GET" && p === "openapi.json") return json(openapi);
  const auth = await authenticateApiKey(req.headers.get("authorization"));
  if (!auth.ok) return auth.status === 429 ? json({ error: { code: "rate_limited" } }, 429, { "retry-after": String(auth.retryAfter ?? 60) }) : error(401, "unauthorized");
  for (const r of ROUTES) {
    const m = r.pattern.exec(p);
    if (!m || r.method !== req.method) continue;
    if (!auth.scopes.includes(r.scope)) return error(403, "missing_scope", { scope: r.scope });
    try {
      return json(await r.run({ actor: auth.actor, url: new URL(req.url), req, id: m[1] ?? "" }));
    } catch (e) {
      if (e instanceof LimitError) return error(422, "limits_failed", { failures: e.failures });
      if (e instanceof NotFoundError) return error(404, "not_found");
      if (e instanceof ForbiddenError) return error(403, "forbidden");
      if (e instanceof AppError) return error(400, e.code, e.params ? { details: e.params } : {});
      console.error("api:", e instanceof Error ? e.message : "failed");
      return error(500, "server_error");
    }
  }
  return error(404, "not_found");
}

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return handle(req, (await params).path);
}
export async function POST(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return handle(req, (await params).path);
}
