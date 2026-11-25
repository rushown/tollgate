import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { z } from "zod";
import { loadEnv, SellerEnv, signTerms, toUnits, emit, JsonStore, PaymentTerms, canonicalTerms, verifyTransferOnChain, type SignedTerms } from "@tollgate/shared";
import { createMerchantHsp, verifyHspWebhook, mapHspPayment, AgenticHsp, splitPaymentId, prIdFor, type PaymentRecord } from "@tollgate/hsp";
import { checkPayment } from "./verify.js";
import { catalog } from "./service.js";

const cfg = loadEnv(SellerEnv);
const AGENT = "seller";
const TERMS_TTL_SEC = 300;
const origin = cfg.SELLER_PUBLIC_URL ?? `http://localhost:${cfg.SELLER_PORT}`;
const CATALOG = catalog(cfg.RWA_LENS_URL);

// Persistent state: survives restarts, so payments can't be redeemed twice.
const store = new JsonStore(`${cfg.DATA_DIR}/seller-state.json`, {
  issued: {} as Record<string, PaymentTerms>,        // termsId -> terms we issued
  consumed: [] as string[],                          // paymentIds (and tx hashes) already redeemed
  webhookPayments: {} as Record<string, PaymentRecord>, // live mode: settlement truth from signed webhooks
  mandateTerms: {} as Record<string, string>,        // mandateId -> termsId
});
const hsp = createMerchantHsp(cfg, (id) => store.get().webhookPayments[id], (id) => {
  const t = store.get().mandateTerms[id]; return t ? store.get().issued[t] : undefined;
});

// Drop expired, unpaid terms every minute.
setInterval(() => store.update((s) => {
  const cutoff = Math.floor(Date.now() / 1000) - 3600;
  for (const [k, t] of Object.entries(s.issued)) if (t.expiresAt < cutoff) delete s.issued[k];
}), 60_000).unref();

const app = new Hono();

// Per-IP rate limit.
const hits = new Map<string, { n: number; reset: number }>();
app.use("*", async (c, next) => {
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const now = Date.now(); const h = hits.get(ip);
  if (!h || h.reset < now) hits.set(ip, { n: 1, reset: now + 60_000 });
  else if (++h.n > 120) return c.json({ error: "rate limited" }, 429);
  await next();
});

app.get("/health", (c) => c.json({ ok: true, hsp: hsp.mode, chainId: cfg.HSK_CHAIN_ID, payChainId: cfg.PAY_CHAIN_ID }));
app.get("/catalog", (c) => c.json(Object.entries(CATALOG).map(([id, v]) => ({ id, description: v.description, price: cfg.SELLER_PRICE, asset: cfg.SETTLEMENT_ASSET }))));

app.get("/api/:ns/:name", async (c) => {
  const resource = `${c.req.param("ns")}/${c.req.param("name")}`;
  const item = CATALOG[resource];
  if (!item) return c.json({ error: "not found" }, 404);

  const paymentId = c.req.header("x-payment-id");
  const termsId = c.req.header("x-terms-id");

  // 1) No payment -> quote signed terms (HTTP 402 Payment Required).
  if (!paymentId || !termsId) {
    const terms: PaymentTerms = {
      version: 1, termsId: "0x" + randomBytes(32).toString("hex"),
      seller: origin, resource, payTo: cfg.SELLER_PAYTO, asset: cfg.SETTLEMENT_ASSET,
      amount: toUnits(cfg.SELLER_PRICE, cfg.ASSET_DECIMALS).toString(),
      chainId: cfg.PAY_CHAIN_ID, expiresAt: Math.floor(Date.now() / 1000) + TERMS_TTL_SEC,
    };
    store.update((s) => { s.issued[terms.termsId] = terms; });
    const signed: SignedTerms = await signTerms(terms, cfg.SELLER_PRIVATE_KEY);
    await emit({ kind: "terms", agent: AGENT, termsId: terms.termsId, amount: terms.amount, payTo: terms.payTo });
    return c.json({ error: "payment required", description: item.description, payment: signed, hsp: `${origin}/hsp` }, 402);
  }

  // 2) Payment claimed -> verify with HSP; never trust the client.
  const terms = store.get().issued[termsId];
  if (!terms || terms.resource !== resource) return c.json({ error: "unknown terms" }, 400);
  if (store.get().consumed.includes(paymentId)) return c.json({ error: "payment already used" }, 409);

  let record: PaymentRecord;
  if (hsp instanceof AgenticHsp) {
    // Payment agent paid through HSP's official server: the payment must be for THESE terms, HSP must report it
    // settled to us, and the token transfer must be on-chain. We never take the buyer's word for any of it.
    let ids; try { ids = splitPaymentId(paymentId); } catch { return c.json({ error: "payment not found" }, 402); }
    if (ids.prId !== prIdFor(termsId)) return c.json({ error: "payment is for different terms" }, 402);
    try { record = await hsp.getPayment(paymentId, terms); } catch { return c.json({ error: "payment not found" }, 402); }
    if (record.status === "settled") {
      if (!record.txHash || store.get().consumed.includes(record.txHash.toLowerCase())) return c.json({ error: "payment already used" }, 409);
      try { await verifyTransferOnChain(cfg.PAY_CHAIN_ID, cfg.PAY_RPC_URL, record.txHash, terms); }
      catch (e) { return c.json({ error: `on-chain check failed: ${(e as Error).message}` }, 402); }
    }
  } else {
    try { record = await hsp.getPayment(paymentId); } catch { return c.json({ error: "payment not found" }, 402); }
  }
  const problem = checkPayment(record, terms);
  if (problem) return c.json({ error: problem }, 402);

  store.update((s) => { s.consumed.push(paymentId); if (record.txHash) s.consumed.push(record.txHash.toLowerCase()); delete s.issued[termsId]; });
  await emit({ kind: "delivered", agent: AGENT, resource });
  return c.json({ resource, paymentId, txHash: record.txHash, data: await item.run() });
});

// ---- HSP merchant proxy: buyers create + execute mandates through us (we hold merchant creds) ----
const MandateReq = z.object({ terms: PaymentTerms, payer: z.string().regex(/^0x[0-9a-fA-F]{40}$/) });
const ExecReq = z.object({ signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) });

app.post("/hsp/mandates", async (c) => {
  const b = MandateReq.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "bad request" }, 400);
  // Only create mandates for terms WE issued, byte-for-byte — buyers can't edit price/recipient.
  const mine = store.get().issued[b.data.terms.termsId];
  if (!mine || canonicalTerms(mine) !== canonicalTerms(b.data.terms)) return c.json({ error: "terms not issued by this seller" }, 400);
  try {
    const m = await hsp.createMandate(mine, b.data.payer);
    store.update((s) => { s.mandateTerms[m.mandateId] = mine.termsId; });
    return c.json(m);
  } catch (e) { return c.json({ error: (e as Error).message }, 400); }
});

app.post("/hsp/mandates/:id/execute", async (c) => {
  const b = ExecReq.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "bad request" }, 400);
  try { return c.json(await hsp.executeMandate(c.req.param("id"), b.data.signature as `0x${string}`)); }
  catch (e) { return c.json({ error: (e as Error).message }, 400); }
});

app.get("/hsp/payments/:id", async (c) => {
  try { return c.json(await hsp.getPayment(c.req.param("id"))); } catch { return c.json({ error: "not found" }, 404); }
});

// ---- HSP webhook (live): signed by HSP with the app secret (docs/en/webhook.md) ----
const Webhook = z.object({
  event_type: z.string().optional(), cart_mandate_id: z.string(), request_id: z.string().optional(), status: z.string(),
  payer_address: z.string().optional(), to_pay_address: z.string().optional(), token_address: z.string().optional(),
  chain: z.string().optional(), product_amount: z.string().optional(), tx_signature: z.string().optional().nullable(),
}).passthrough();
app.post("/webhooks/hsp", async (c) => {
  const raw = await c.req.text();
  if (!verifyHspWebhook(raw, c.req.header("x-signature"), cfg.HSP_APP_SECRET ?? "")) return c.json({ code: 1, msg: "Invalid signature" }, 401);
  let body: unknown; try { body = JSON.parse(raw); } catch { return c.json({ code: 1, msg: "bad payload" }, 400); }
  const p = Webhook.safeParse(body);
  if (!p.success) return c.json({ code: 1, msg: "bad payload" }, 400);
  const w = p.data;
  const termsId = store.get().mandateTerms[w.cart_mandate_id];
  const terms = termsId ? store.get().issued[termsId] : undefined;
  // Unknown or already-redeemed order: acknowledge (2xx) so HSP stops retrying, but record nothing.
  if (!terms) return c.json({ code: 0 });
  const rec = mapHspPayment(w, w.cart_mandate_id, terms, cfg.ASSET_DECIMALS, cfg.HSP_SETTLE_AT);
  // Idempotent: never downgrade a settled payment; retries of the same event change nothing.
  const prev = store.get().webhookPayments[w.cart_mandate_id];
  if (prev?.status === "settled") return c.json({ code: 0 });
  store.update((s) => { s.webhookPayments[w.cart_mandate_id] = rec; });
  if (rec.status === "settled") await emit({ kind: "settled", agent: AGENT, paymentId: w.cart_mandate_id, txHash: rec.txHash });
  return c.json({ code: 0 });
});

serve({ fetch: app.fetch, port: cfg.SELLER_PORT, hostname: process.env.BIND_HOST ?? "127.0.0.1" }, () =>
  console.log(`seller-agent on ${origin} (HSP ${hsp.mode}, chain ${cfg.HSK_CHAIN_ID}, data from ${cfg.RWA_LENS_URL})`));
