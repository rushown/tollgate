import type { Hex } from "viem";
import type { PaymentTerms, TypedDataEnvelope } from "@tollgate/shared";
import type { HspClient, PaymentMandate, PaymentRecord, PaymentStatus } from "./types.js";
import { McpClient, containerWith } from "./mcp.js";
import { unitsToDecimal, NETWORK_NAMES } from "./live.js";

/**
 * HSP Agentic Payment: HashKey's official agent-payment server for hackathon teams
 * (`https://mcp-qa.hashkeymerchant.com/`, MCP, IP-allowlisted, testnets). HSP holds the merchant keys and its Gateway
 * broadcasts the transfer; the payer only signs an EIP-3009 authorization. Flow (the payment agent = our BUYER):
 *
 *   create_order(merchant_name, pay_to, cart_mandate)  -> flow_id, payment_request_id
 *   get_order(flow_id)                                  -> checked against what we created
 *   prepare_payment(flow_id, payer, protocol)           -> eip712 + payment_payload + payment_mandate_contents + cart_hash
 *   [buyer checks the typed data against the seller's terms, then signs]
 *   finalize_payment(signature, payment_payload, payment_mandate_contents, cart_hash) -> payment_mandate_json
 *   submit_payment(payment_mandate_json)                -> Gateway executes on-chain
 *   query_payment(flow_id, payment_request_id, expected_merchant_name) -> status, tx_signature
 *
 * The payment_request_id is derived from the seller's termsId, so the seller can tell which terms a payment is for.
 * paymentId handed to the seller = `${flow_id}~${payment_request_id}`.
 */
export const AGENTIC_NETWORKS: Record<number, string> = { ...NETWORK_NAMES, 421614: "arbitrum-sepolia" };
export const prIdFor = (termsId: string) => `TG-${termsId.slice(2, 34)}`;
export const splitPaymentId = (paymentId: string) => {
  const [flowId, prId, ...rest] = paymentId.split("~");
  if (!flowId || !prId || rest.length || !/^[A-Za-z0-9_.:-]{1,128}$/.test(flowId) || !/^[A-Za-z0-9_.:-]{1,128}$/.test(prId)) throw new Error("bad payment id");
  return { flowId, prId };
};

const SETTLED = ["payment-included", "payment-safe", "payment-finalized"];
const lc = (v: unknown) => String(v ?? "").toLowerCase();

export interface AgenticOptions {
  url: string; merchantName: string; decimals: number; coin?: string; protocol?: "eip3009";
  settleAt?: "payment-included" | "payment-safe" | "payment-finalized"; mcp?: McpClient;
}

interface Prepared { terms: PaymentTerms; flowId: string; prId: string; prep: Record<string, unknown> }

export class AgenticHsp implements HspClient {
  readonly mode = "agentic" as const;
  readonly mcp: McpClient;
  private prepared = new Map<string, Prepared>();
  constructor(private o: AgenticOptions) { this.mcp = o.mcp ?? new McpClient(o.url); }

  async createMandate(terms: PaymentTerms, payer: string): Promise<PaymentMandate> {
    if (terms.expiresAt * 1000 < Date.now()) throw new Error("terms expired");
    const network = AGENTIC_NETWORKS[terms.chainId];
    if (!network) throw new Error(`HSP: unsupported payment chain ${terms.chainId}`);
    const usd = unitsToDecimal(terms.amount, this.o.decimals);
    const prId = prIdFor(terms.termsId);
    const contents = {
      id: `TGC-${terms.termsId.slice(2, 26)}-${Date.now()}`,
      user_cart_confirmation_required: false,
      payment_request: {
        method_data: [{ supported_methods: "https://www.x402.org/", data: { x402Version: 2, network, chain_id: terms.chainId, contract_address: terms.asset, pay_to: terms.payTo, coin: this.o.coin ?? "USDC" } }],
        details: { id: prId, display_items: [{ label: terms.resource.slice(0, 120), amount: { currency: "USD", value: usd } }], total: { label: "Total", amount: { currency: "USD", value: usd } } },
      },
      cart_expiry: new Date(Math.max(terms.expiresAt * 1000, Date.now() + 15 * 60_000)).toISOString().replace(/\.\d{3}Z$/, "Z"),
      merchant_name: this.o.merchantName,
    };
    const order = containerWith(await this.mcp.call("create_order", { merchant_name: this.o.merchantName, pay_to: terms.payTo, cart_mandate: { contents } }), "flow_id");
    const flowId = String(order.flow_id ?? ""); const gotPr = String(order.payment_request_id ?? "");
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(flowId)) throw new Error("create_order returned no usable flow_id");
    if (gotPr && gotPr !== prId) throw new Error("create_order changed the payment_request_id");

    // The order HSP stored must be the order we asked for.
    const got = containerWith(await this.mcp.call("get_order", { flow_id: flowId }), "method_data");
    const bad = checkOrder(got, terms, this.o.merchantName, prId);
    if (bad) throw new Error(`refusing to pay: HSP order ${bad} differs from the terms`);

    const prep = containerWith(await this.mcp.call("prepare_payment", { flow_id: flowId, payer, protocol: this.o.protocol ?? "eip3009" }), "eip712");
    const typedData = normalizeTypedData(prep.eip712);
    checkPreparedConsistency(prep, typedData);
    const mandateId = `${flowId}~${prId}`;
    this.prepared.set(mandateId, { terms, flowId, prId, prep });
    return { mandateId, terms, payer, typedData };
  }

  async executeMandate(mandateId: string, signature: Hex): Promise<PaymentRecord> {
    const p = this.prepared.get(mandateId);
    if (!p) throw new Error("unknown mandate");
    this.prepared.delete(mandateId); // one signature -> one submission, never resent
    const fin = await this.mcp.call("finalize_payment", {
      signature, payment_payload: p.prep.payment_payload, payment_mandate_contents: p.prep.payment_mandate_contents, cart_hash: p.prep.cart_hash,
    });
    const pmj = containerWith(fin, "payment_mandate_json").payment_mandate_json;
    if (!pmj) throw new Error("finalize_payment returned no payment_mandate_json");
    await this.mcp.call("submit_payment", { payment_mandate_json: pmj }, 120_000);
    const t = p.terms;
    return { paymentId: mandateId, mandateId, status: "pending", payer: "", payTo: t.payTo, asset: t.asset, amount: t.amount, chainId: t.chainId, termsId: t.termsId };
  }

  /** Read-only status from HSP. Callers that release value must also check the transfer on-chain. */
  async getPayment(paymentId: string, terms?: PaymentTerms): Promise<PaymentRecord> {
    const { flowId, prId } = splitPaymentId(paymentId);
    const q = await this.mcp.call("query_payment", { flow_id: flowId, payment_request_id: prId, expected_merchant_name: this.o.merchantName });
    return mapQuery(q, paymentId, prId, terms, this.o.settleAt ?? "payment-included");
  }
}

/** Fields of get_order that must match what we created. Returns the first mismatching field. */
export function checkOrder(got: Record<string, unknown>, t: PaymentTerms, merchantName: string, prId: string): string | null {
  if (got.merchant_name !== undefined && got.merchant_name !== merchantName) return "merchant_name";
  if (got.payment_request_id !== undefined && got.payment_request_id !== prId) return "payment_request_id";
  const rows = got.method_data;
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || typeof rows[0] !== "object") return "method_data";
  const m = ((rows[0] as Record<string, unknown>).data ?? rows[0]) as Record<string, unknown>;
  if (lc(m.pay_to) !== lc(t.payTo)) return "pay_to";
  if (lc(m.contract_address) !== lc(t.asset)) return "contract_address";
  if (Number(m.chain_id) !== t.chainId) return "chain_id";
  return null;
}

/** HSP sends chainId as a hex string and includes EIP712Domain; signers want a number and no EIP712Domain. */
export function normalizeTypedData(raw: unknown): TypedDataEnvelope {
  const td = (typeof raw === "string" ? JSON.parse(raw) : raw) as TypedDataEnvelope | undefined;
  if (!td || typeof td !== "object" || !td.domain || !td.types || !td.message) throw new Error("prepare_payment returned no typed data");
  const { EIP712Domain: _drop, ...types } = td.types;
  return { domain: { ...td.domain, chainId: Number(td.domain.chainId) }, types, primaryType: td.primaryType, message: td.message };
}

/** The x402 payload HSP will submit must carry the same authorization we are about to sign. */
export function checkPreparedConsistency(prep: Record<string, unknown>, td: TypedDataEnvelope) {
  let pp = prep.payment_payload as Record<string, any> | string | undefined;
  if (typeof pp === "string") { try { pp = JSON.parse(pp); } catch { pp = undefined; } }
  if (!pp || typeof pp !== "object") throw new Error("prepare_payment returned no payment_payload");
  const auth = pp.payload?.authorization ?? {};
  for (const k of ["from", "to", "value", "validAfter", "validBefore", "nonce"]) {
    if (lc(auth[k]) !== lc(td.message[k])) throw new Error(`refusing to sign: payment_payload ${k} differs from the typed data`);
  }
  const acc = pp.accepted ?? {};
  if (lc(acc.payTo) !== lc(td.message.to) || lc(acc.asset) !== lc(td.domain.verifyingContract)) throw new Error("refusing to sign: payment_payload target differs");
  if (acc.network && acc.network !== `eip155:${Number(td.domain.chainId)}`) throw new Error("refusing to sign: payment_payload network differs");
}

export function mapQuery(q: Record<string, unknown>, paymentId: string, prId: string, terms: PaymentTerms | undefined, settleAt: string): PaymentRecord {
  const c = "payment" in q && q.payment && typeof q.payment === "object" ? (q.payment as Record<string, unknown>) : containerWith(q, "status");
  const status = String(c.status ?? q.status ?? "");
  const txRaw = String(c.tx_signature ?? q.tx_signature ?? "");
  const tx = /^0x[0-9a-fA-F]{64}$/.test(txRaw) ? (txRaw as Hex) : undefined;
  let s: PaymentStatus = "pending";
  if (status === "payment-failed" || status === "payment-timeout") s = "failed";
  else if (SETTLED.includes(status) && SETTLED.indexOf(status) >= SETTLED.indexOf(settleAt) && tx) s = "settled";
  const prOk = String(c.payment_request_id ?? prId) === prId;
  if (!prOk) s = "failed";
  return {
    paymentId, mandateId: paymentId, status: s, payer: String(c.payer_address ?? ""),
    payTo: String(c.to_pay_address ?? terms?.payTo ?? ""), asset: String(c.token_address ?? terms?.asset ?? ""),
    amount: terms?.amount ?? "0", chainId: terms?.chainId ?? 0, termsId: terms?.termsId ?? "", txHash: tx,
  };
}
