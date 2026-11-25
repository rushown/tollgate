import { randomBytes } from "node:crypto";
import { keccak256, toHex, verifyTypedData, type Hex, type Address } from "viem";
import { buildAuthorization, type PaymentTerms } from "@tollgate/shared";
import type { HspClient, PaymentMandate, PaymentRecord } from "./types.js";

/**
 * Local HSP stand-in (refused on mainnet by loadEnv). It is honest about what it
 * checks: it builds a real EIP-3009 authorization and cryptographically verifies
 * the payer's signature — only the on-chain transfer is simulated.
 */
export class MockHsp implements HspClient {
  readonly mode = "mock" as const;
  private mandates = new Map<string, PaymentMandate>();
  private payments = new Map<string, PaymentRecord>();

  async createMandate(terms: PaymentTerms, payer: string): Promise<PaymentMandate> {
    if (terms.expiresAt * 1000 < Date.now()) throw new Error("terms expired");
    const mandateId = "mock_cm_" + randomBytes(8).toString("hex");
    const m: PaymentMandate = { mandateId, terms, payer, typedData: buildAuthorization(terms, payer as Address, toHex(randomBytes(32))) };
    this.mandates.set(mandateId, m);
    return m;
  }

  async executeMandate(mandateId: string, signature: Hex): Promise<PaymentRecord> {
    const m = this.mandates.get(mandateId);
    if (!m) throw new Error("unknown mandate");
    const ok = await verifyTypedData({ address: m.payer as Address, ...(m.typedData as any), signature });
    if (!ok) throw new Error("invalid payer signature");
    this.mandates.delete(mandateId); // single use
    const rec: PaymentRecord = {
      paymentId: "mock_p_" + randomBytes(8).toString("hex"),
      mandateId, status: "settled", payer: m.payer,
      payTo: m.terms.payTo, asset: m.terms.asset, amount: m.terms.amount,
      chainId: m.terms.chainId, termsId: m.terms.termsId,
      txHash: keccak256(signature),
    };
    this.payments.set(rec.paymentId, rec);
    return rec;
  }

  async getPayment(paymentId: string): Promise<PaymentRecord> {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error("unknown payment");
    return p;
  }
}
