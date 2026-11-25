import type { Hex } from "viem";
import type { PaymentTerms } from "@tollgate/shared";
import type { HspClient, PaymentMandate, PaymentRecord } from "./types.js";

/** Buyer-side client for the seller's /hsp/* merchant proxy (mock or live behind it). */
export class SellerHspProxy implements HspClient {
  constructor(private baseUrl: string, readonly mode: "mock" | "live") {}
  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.baseUrl + path, {
      method, headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000), redirect: "error",
    });
    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new Error(`HSP proxy ${path} -> ${res.status} ${json?.error ?? ""}`.trim());
    return json as T;
  }
  createMandate(terms: PaymentTerms, payer: string) { return this.req<PaymentMandate>("POST", "/mandates", { terms, payer }); }
  executeMandate(mandateId: string, signature: Hex) { return this.req<PaymentRecord>("POST", `/mandates/${encodeURIComponent(mandateId)}/execute`, { signature }); }
  getPayment(paymentId: string) { return this.req<PaymentRecord>("GET", `/payments/${encodeURIComponent(paymentId)}`); }
}
