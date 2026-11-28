import type { Hex } from "viem";
import type { PaymentTerms, TypedDataEnvelope } from "@tollgate/shared";

/**
 * Everything the agents need from HSP, behind one interface.
 * The SELLER is the HSP merchant: it holds merchant credentials and hosts this
 * interface at /hsp/* (exactly how public HSP integrations proxy the gateway).
 * The buyer reaches it through `SellerHspProxy` and independently verifies
 * everything it signs (EIP-3009 check) and everything it's told (on-chain receipt).
 */
export interface PaymentMandate {
  mandateId: string;          // HSP cart_mandate_id
  terms: PaymentTerms;
  payer: string;
  typedData: TypedDataEnvelope; // what the payer signs (EIP-3009 TransferWithAuthorization)
  checkoutUrl?: string;       // HSP hosted checkout, when provided
}

export type PaymentStatus = "pending" | "settled" | "failed" | "expired";

export interface PaymentRecord {
  paymentId: string;
  mandateId: string;
  status: PaymentStatus;
  payer: string;
  payTo: string;
  asset: string;
  amount: string;     // base units
  chainId: number;
  termsId: string;    // binds payment -> the exact terms the seller issued
  txHash?: Hex;
  hspStatus?: string; // HSP's own status string, when known
}

export interface HspClient {
  readonly mode: "mock" | "live" | "agentic";
  createMandate(terms: PaymentTerms, payer: string): Promise<PaymentMandate>;
  executeMandate(mandateId: string, signature: Hex): Promise<PaymentRecord>;
  getPayment(paymentId: string): Promise<PaymentRecord>;
}
