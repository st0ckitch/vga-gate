/** The description of /api/v1. The routes in src/app/api/v1 are checked against it by a test. */
const list = (ref: string) => ({ type: "object", properties: { data: { type: "array", items: { $ref: `#/components/schemas/${ref}` } }, next: { type: ["string", "null"] } } });
const one = (ref: string) => ({ type: "object", properties: { data: { $ref: `#/components/schemas/${ref}` } } });
const ok = (schema: object) => ({ "200": { description: "OK", content: { "application/json": { schema } } }, "401": { description: "Missing, wrong or revoked key" }, "403": { description: "The key lacks the scope, or the user it acts as is not allowed" }, "404": { description: "Not found, or not yours" }, "429": { description: "More than 120 requests in a minute" } });
const idParam = [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }];
const sec = (scope: string) => [{ apiKey: [scope] }];

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Auction Desk API",
    version: "1",
    description:
      "For a CRM. A key acts as one user and never sees more than that user: a client's key gets no cost price, margin, buyer number or staff note. The API can create a bid request. It cannot place a bid at an auction: a person who is an authorised bidder does that on the auction's own site.",
  },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: { apiKey: { type: "http", scheme: "bearer", description: "Authorization: Bearer ad_..." } },
    schemas: {
      User: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, email: { type: "string" }, status: { type: "string" }, roles: { type: "array", items: { type: "object" } } } },
      Lot: { type: "object", properties: { id: { type: "string" }, auction: { type: "string" }, lotNumber: { type: "string" }, vin: { type: ["string", "null"] }, year: { type: ["integer", "null"] }, make: { type: ["string", "null"] }, model: { type: ["string", "null"] }, saleAt: { type: ["string", "null"], format: "date-time" }, highBid: { type: ["string", "null"] }, listed: { type: "boolean" } } },
      BidRequest: { type: "object", properties: { id: { type: "string" }, status: { type: "string", enum: ["draft", "requested", "approved", "rejected", "cancelled", "expired", "placed", "awaiting_seller", "won", "lost"] }, maxAmount: { type: "string" }, bidType: { type: "string" }, lotId: { type: "string" }, lotNumber: { type: "string" } } },
      NewBidRequest: { type: "object", required: ["lotId", "maxAmount", "bidType"], properties: { lotId: { type: "string", format: "uuid" }, maxAmount: { type: "string", example: "3000" }, bidType: { type: "string", enum: ["pre_bid", "live"] }, clientId: { type: "string", format: "uuid" }, note: { type: "string" } } },
      Purchase: { type: "object", properties: { id: { type: "string" }, lotNumber: { type: "string" }, amount: { type: "string" }, paymentDeadline: { type: "string", format: "date" }, stage: { type: "string" }, state: { type: "string" } } },
      Invoice: { type: "object", properties: { id: { type: "string" }, number: { type: "string" }, status: { type: "string" }, total: { type: "string" }, paid: { type: "string" }, balance: { type: "string" }, state: { type: "string" } } },
    },
  },
  paths: {
    "/users": { get: { summary: "People the key's user may see", security: sec("users:read"), responses: ok(list("User")) } },
    "/lots": { get: { summary: "Search lots (read only)", security: sec("lots:read"), parameters: ["q", "auction", "make", "model", "yearFrom", "yearTo", "state", "saleFrom", "saleTo", "after"].map((name) => ({ name, in: "query", schema: { type: "string" } })), responses: ok(list("Lot")) } },
    "/lots/{id}": { get: { summary: "One lot", security: sec("lots:read"), parameters: idParam, responses: ok(one("Lot")) } },
    "/bid-requests": {
      get: { summary: "Bid requests of the key's user", security: sec("bids:read"), responses: ok(list("BidRequest")) },
      post: {
        summary: "Create a bid request and send it for approval. This never places a bid.",
        security: sec("bids:write"),
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/NewBidRequest" } } } },
        responses: { ...ok(one("BidRequest")), "422": { description: "A limit blocks the request. The body lists which limit failed and by how much. The request is kept as a draft." } },
      },
    },
    "/bid-requests/{id}": { get: { summary: "One bid request", security: sec("bids:read"), parameters: idParam, responses: ok(one("BidRequest")) } },
    "/purchases": { get: { summary: "Purchases", security: sec("purchases:read"), responses: ok(list("Purchase")) } },
    "/purchases/{id}": { get: { summary: "One purchase with its stages", security: sec("purchases:read"), parameters: idParam, responses: ok(one("Purchase")) } },
    "/invoices": { get: { summary: "Invoices", security: sec("invoices:read"), responses: ok(list("Invoice")) } },
    "/invoices/{id}": { get: { summary: "One invoice with lines and payments", security: sec("invoices:read"), parameters: idParam, responses: ok(one("Invoice")) } },
  },
  "x-webhooks": {
    signature: "Header X-AuctionDesk-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of '<t>.<raw body>' with the webhook's secret>. Reject a t older than five minutes. Deliveries are retried after 1, 5, 30, 120 and 720 minutes; use the id field to ignore repeats.",
    events: ["bid.approved", "bid.won", "purchase.stage_changed", "invoice.paid"],
  },
} as const;
