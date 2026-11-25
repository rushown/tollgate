import { createHash, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { toHex, type Hex, type Address } from "viem";
import { buildAuthorization, type PaymentTerms } from "@tollgate/shared";
import type { HspClient, PaymentMandate, PaymentRecord, PaymentStatus } from "./types.js";
import { signEs256kJwt } from "./jwt.js";

/**
 * Real HSP client (runs inside the SELLER, which is the HSP merchant).
 *
 * MERCHANT side — implemented from the official docs (hashkey-merchant.github.io, docs/en/*.md):
 *   - every /api/v1/merchant/* call: HMAC-SHA256 headers X-App-Key / X-Signature / X-Timestamp / X-Nonce,
 *     message = METHOD\nPATH\nQUERY\nsha256(canonicalJSON(body))\nts\nnonce
 *   - POST /api/v1/merchant/orders with { cart_mandate: { contents, merchant_authorization } }
 *     merchant_authorization = ES256K JWT { iss, sub, aud:"HashkeyMerchant", iat, exp, jti, cart_hash }
 *     cart_hash = sha256(canonicalJSON(contents))
 *   - GET /api/v1/merchant/payments?cart_mandate_id=... (array of payment records)
 *   - statuses payment-included | payment-safe | payment-finalized | payment-failed (+ earlier non-terminal ones)
 *
 * PAYER side — NOT in the official docs. The docs only name the route `/api/v1/payment/pay-mandate` in a diagram.
 * The body below follows the hosted checkout's wire format as documented by other HSP integrators
 * (see docs/HSP_NOTES.md). It is isolated in `buildPaymentMandate` + `executeMandate`; if the gateway refuses it,
 * the order can still be paid at `checkoutUrl` and `getPayment` will pick it up from the merchant API / webhook.
 */
export interface LiveHspOptions {
  baseUrl: string; appKey: string; appSecret: string; merchantKey: Hex;
  webhookStoreLookup: (mandateId: string) => PaymentRecord | undefined;
  /** Terms the seller issued for a mandate (persisted by the seller, so lookups survive restarts). */
  termsLookup?: (mandateId: string) => PaymentTerms | undefined;
  merchantName?: string; assetDecimals?: number; coin?: string;
  tokenName?: string; tokenVersion?: string; timeoutMs?: number;
  /** Count a payment as settled from this status on. Docs: "payment-included is often sufficient" for small amounts. */
  settleAt?: "payment-included" | "payment-safe" | "payment-finalized";
}

const X402 = "https://www.x402.org/";
export const NETWORK_NAMES: Record<number, string> = { 133: "hashkey-testnet", 177: "hashkey", 11155111: "sepolia", 84532: "base-sepolia" };

/** RFC 8785-style canonical JSON as the docs define it: recursively sorted keys, compact. */
export function canonicalJson(v: unknown): string {
  const sort = (x: unknown): unknown => {
    if (x === null || typeof x !== "object") return x;
    if (Array.isArray(x)) return x.map(sort);
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(x as object).sort()) o[k] = sort((x as Record<string, unknown>)[k]);
    return o;
  };
  return JSON.stringify(sort(v));
}
export const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** HMAC request signature per docs/en/authentication.md. Exported for tests. */
export function signRequest(appSecret: string, method: string, path: string, query: string, body: unknown | undefined, ts: number, nonce: string): string {
  const bodyHash = body === undefined ? "" : sha256Hex(canonicalJson(body));
  const message = `${method.toUpperCase()}\n${path}\n${query}\n${bodyHash}\n${ts}\n${nonce}`;
  return createHmac("sha256", appSecret).update(message).digest("hex");
}

/** Base units -> decimal string ("50000", 6) -> "0.05". */
export function unitsToDecimal(units: string, decimals: number): string {
  const s = BigInt(units).toString().padStart(decimals + 1, "0");
  const i = s.slice(0, s.length - decimals); const f = s.slice(s.length - decimals).replace(/0+$/, "");
  return f ? `${i}.${f}` : i;
}
/** Decimal string -> base units; throws on more precision than the token has. */
export function decimalToUnits(v: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(v)) throw new Error(`bad amount ${v}`);
  const [i = "0", f = ""] = v.split(".");
  if (f.replace(/0+$/, "").length > decimals) throw new Error(`amount ${v} exceeds ${decimals} decimals`);
  return BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

/** Build the Cart Mandate `contents` for one purchase. Exported for tests. */
export function buildCartContents(terms: PaymentTerms, ids: { cartMandateId: string; paymentRequestId: string }, opts: { merchantName: string; decimals: number; coin: string }) {
  const network = NETWORK_NAMES[terms.chainId];
  if (!network) throw new Error(`HSP: unsupported chain ${terms.chainId}`);
  const usd = unitsToDecimal(terms.amount, opts.decimals); // USDC/USDT priced 1:1 in USD
  return {
    id: ids.cartMandateId,
    user_cart_confirmation_required: false, // agent-to-agent: the buyer agent's policy is the confirmation
    payment_request: {
      method_data: [{
        supported_methods: X402,
        data: { x402Version: 2, network, chain_id: terms.chainId, contract_address: terms.asset, pay_to: terms.payTo, coin: opts.coin },
      }],
      details: {
        id: ids.paymentRequestId,
        display_items: [{ label: terms.resource, amount: { currency: "USD", value: usd } }],
        total: { label: "Total", amount: { currency: "USD", value: usd } },
      },
    },
    cart_expiry: new Date(terms.expiresAt * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    merchant_name: opts.merchantName,
  };
}
export type CartContents = ReturnType<typeof buildCartContents>;

const Envelope = z.object({ code: z.number(), msg: z.string().optional(), data: z.unknown().optional() }).passthrough();
const OrderData = z.object({ payment_request_id: z.string(), payment_url: z.string().url(), multi_pay: z.boolean().optional() }).passthrough();
export const HspPaymentItem = z.object({
  content_id: z.string().optional(), payment_request_id: z.string().optional(), flow_id: z.string().optional(),
  status: z.string(), payer_address: z.string().optional(), to_pay_address: z.string().optional(),
  token_address: z.string().optional(), chain: z.string().optional(),
  product_amount: z.string().optional(), order_amount: z.string().optional(), pay_amount: z.string().optional(),
  tx_signature: z.string().optional().nullable(),
}).passthrough();
export type HspPaymentItem = z.infer<typeof HspPaymentItem>;

const SETTLED_ORDER = ["payment-included", "payment-safe", "payment-finalized"];
/** Map an HSP payment record onto ours, checking it against the terms we issued. Exported for tests + webhook. */
export function mapHspPayment(p: Pick<HspPaymentItem, "status" | "payer_address" | "to_pay_address" | "token_address" | "chain" | "product_amount" | "tx_signature">,
  mandateId: string, terms: PaymentTerms, decimals: number, settleAt: string = "payment-included"): PaymentRecord {
  let status: PaymentStatus = "pending";
  if (p.status === "payment-failed") status = "failed";
  else if (SETTLED_ORDER.indexOf(p.status) >= SETTLED_ORDER.indexOf(settleAt) && SETTLED_ORDER.includes(p.status)) status = "settled";
  // Fields HSP reports win over the terms, so checkPayment() compares real values against what we issued.
  const chainId = p.chain?.startsWith("eip155:") ? Number(p.chain.slice(7)) : terms.chainId;
  let amount = terms.amount;
  if (p.product_amount) { try { amount = decimalToUnits(p.product_amount, decimals).toString(); } catch { amount = "0"; } }
  const tx = p.tx_signature && /^0x[0-9a-fA-F]{64}$/.test(p.tx_signature) ? (p.tx_signature as Hex) : undefined;
  if (status === "settled" && !tx) status = "pending"; // never settle without an on-chain reference
  return {
    paymentId: mandateId, mandateId, status, payer: p.payer_address ?? "",
    payTo: p.to_pay_address ?? "", asset: p.token_address ?? "", amount, chainId, termsId: terms.termsId, txHash: tx,
  };
}

interface Pending { mandate: PaymentMandate; contents: CartContents; flowId: string; paymentRequestId: string }

export class LiveHsp implements HspClient {
  readonly mode = "live" as const;
  private pending = new Map<string, Pending>();
  private terms = new Map<string, PaymentTerms>();
  constructor(private o: LiveHspOptions) {
    if (!o.baseUrl.startsWith("https://")) throw new Error("HSP_BASE_URL must be https");
    if (!o.appSecret) throw new Error("HSP live mode needs HSP_APP_SECRET");
  }
  private get decimals() { return this.o.assetDecimals ?? 6; }

  private async merchant(method: "GET" | "POST", path: string, query = "", body?: unknown): Promise<unknown> {
    const ts = Math.floor(Date.now() / 1000); const nonce = randomBytes(16).toString("hex");
    const raw = body === undefined ? undefined : canonicalJson(body); // send the canonical bytes so both hash readings agree
    const res = await fetch(this.o.baseUrl + path + (query ? `?${query}` : ""), {
      method,
      headers: {
        ...(raw ? { "content-type": "application/json" } : {}),
        "X-App-Key": this.o.appKey, "X-Timestamp": String(ts), "X-Nonce": nonce,
        "X-Signature": signRequest(this.o.appSecret, method, path, query, body, ts, nonce),
      },
      body: raw, signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000), redirect: "error",
    });
    const env = Envelope.safeParse(await res.json().catch(() => null));
    if (!env.success) throw new Error(`HSP ${method} ${path} -> HTTP ${res.status}`);
    if (env.data.code !== 0) throw new Error(`HSP ${method} ${path} -> ${env.data.code} ${String(env.data.msg ?? "").slice(0, 120)}`);
    return env.data.data;
  }

  async createMandate(terms: PaymentTerms, payer: string): Promise<PaymentMandate> {
    if (terms.expiresAt * 1000 < Date.now()) throw new Error("terms expired");
    const stamp = `${terms.termsId.slice(2, 14)}-${Date.now()}`;
    const ids = { cartMandateId: `TOLLGATE-${stamp}`, paymentRequestId: `PAY-REQ-${stamp}` };
    const contents = buildCartContents(terms, ids, { merchantName: this.o.merchantName ?? "Tollgate", decimals: this.decimals, coin: this.o.coin ?? "USDC" });
    const iat = Math.floor(Date.now() / 1000);
    const name = this.o.merchantName ?? "Tollgate";
    const merchant_authorization = signEs256kJwt({
      iss: name, sub: name, aud: "HashkeyMerchant", iat, exp: iat + 3600,
      jti: `JWT-${iat}-${randomBytes(6).toString("hex")}`, cart_hash: sha256Hex(canonicalJson(contents)),
    }, this.o.merchantKey);
    const order = OrderData.parse(await this.merchant("POST", "/api/v1/merchant/orders", "", { cart_mandate: { contents, merchant_authorization } }));
    const flowId = new URL(order.payment_url).pathname.split("/").filter(Boolean).pop() ?? "";
    const mandate: PaymentMandate = {
      mandateId: ids.cartMandateId, terms, payer,
      typedData: buildAuthorization(terms, payer as Address, toHex(randomBytes(32)), this.o.tokenName, this.o.tokenVersion),
      checkoutUrl: order.payment_url,
    };
    this.pending.set(mandate.mandateId, { mandate, contents, flowId, paymentRequestId: order.payment_request_id });
    this.terms.set(mandate.mandateId, terms);
    return mandate;
  }

  async executeMandate(mandateId: string, signature: Hex): Promise<PaymentRecord> {
    const p = this.pending.get(mandateId);
    if (!p) throw new Error("unknown mandate");
    const body = buildPaymentMandate(p, signature, this.o.tokenName ?? "USD Coin", this.o.tokenVersion ?? "2");
    const res = await fetch(this.o.baseUrl + "/api/v1/payment/pay-mandate", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000), redirect: "error",
    });
    const env = Envelope.safeParse(await res.json().catch(() => null));
    if (!env.success || env.data.code !== 0) {
      throw new Error(`HSP pay-mandate refused (${env.success ? env.data.code : `HTTP ${res.status}`}); order can still be paid at ${p.mandate.checkoutUrl}`);
    }
    this.pending.delete(mandateId);
    const m = p.mandate;
    return { paymentId: mandateId, mandateId, status: "pending", payer: m.payer, payTo: m.terms.payTo, asset: m.terms.asset, amount: m.terms.amount, chainId: m.terms.chainId, termsId: m.terms.termsId };
  }

  /** Settlement truth: the signed webhook if it arrived, else the merchant payments API. */
  async getPayment(paymentId: string): Promise<PaymentRecord> {
    const hook = this.o.webhookStoreLookup(paymentId);
    if (hook?.status === "settled" || hook?.status === "failed") return hook;
    const terms = this.terms.get(paymentId) ?? this.o.termsLookup?.(paymentId);
    if (!terms) throw new Error("unknown payment");
    const data = await this.merchant("GET", "/api/v1/merchant/payments", `cart_mandate_id=${encodeURIComponent(paymentId)}`);
    const items = z.array(HspPaymentItem).parse(Array.isArray(data) ? data : [data]);
    if (!items.length) throw new Error("unknown payment");
    const best = items.find((i) => SETTLED_ORDER.includes(i.status)) ?? items[0]!;
    return mapHspPayment(best, paymentId, terms, this.decimals, this.o.settleAt);
  }
}

/**
 * Payer wire format of the hosted checkout (UNVERIFIED against a live gateway — see docs/HSP_NOTES.md).
 * The EIP-3009 signature is what actually authorizes the transfer; user_authorization only binds the hashes.
 */
export function buildPaymentMandate(p: { mandate: PaymentMandate; contents: CartContents; flowId: string; paymentRequestId: string }, signature: Hex, tokenName: string, tokenVersion: string, now = new Date()) {
  const { terms } = p.mandate; const msg = p.mandate.typedData.message;
  const paymentPayload = {
    x402Version: 2,
    payload: { signature, authorization: { from: msg.from, to: msg.to, value: String(msg.value), validAfter: String(msg.validAfter), validBefore: String(msg.validBefore), nonce: msg.nonce } },
    accepted: { scheme: "exact", network: `eip155:${terms.chainId}`, asset: terms.asset, amount: terms.amount, payTo: terms.payTo, maxTimeoutSeconds: 3600, extra: { protocol: "eip3009", name: tokenName, version: tokenVersion } },
    resource: { url: `${terms.seller}/api/${terms.resource}`, description: terms.resource, mimeType: "application/json" },
  };
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const requestId = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  const contents = {
    payment_mandate_id: p.paymentRequestId,
    payment_details_id: requestId,
    payment_details_total: { ...p.contents.payment_request.details.total, pending: false },
    payment_response: {
      request_id: p.paymentRequestId,
      method_name: X402,
      details: { payment_payload: Buffer.from(JSON.stringify(paymentPayload)).toString("base64") },
      shipping_address: null, shipping_option: null, payer_name: null, payer_email: null, payer_phone: null,
    },
    merchant_agent: "HashkeyMerchant",
    timestamp: now.toISOString(),
  };
  const iat = Math.floor(now.getTime() / 1000);
  const claims = {
    aud: "HashkeyMerchant", nonce: toHex(randomBytes(32)), iat, exp: Math.floor(Date.parse(p.contents.cart_expiry) / 1000),
    iss: String(msg.from), transaction_data: [sha256Hex(canonicalJson(p.contents)), sha256Hex(canonicalJson(contents))],
  };
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const input = `${b64({ alg: "HS256" })}.${b64(claims)}`;
  const user_authorization = `${input}.${createHmac("sha256", Buffer.from(String(msg.from), "utf8")).update(input).digest("base64url")}`;
  return { flow_id: p.flowId, payment_mandate: { payment_mandate_contents: contents, user_authorization } };
}
