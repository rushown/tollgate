import { z } from "zod";
import { isAddress, keccak256, toHex, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { verifyMessage } from "viem";

/**
 * Payment terms a seller agent returns with HTTP 402.
 * Shape follows the AP2 idea (HSP is built on AP2): the seller states exactly
 * what it wants; the buyer turns it into a Payment Mandate and signs it.
 */
export const PaymentTerms = z.object({
  version: z.literal(1),
  termsId: z.string().regex(/^0x[0-9a-f]{64}$/),       // random 32 bytes, single use
  seller: z.string().url(),                             // origin the buyer called
  resource: z.string().min(1).max(512),                 // what is being bought
  payTo: z.string().refine(isAddress),
  asset: z.string().refine(isAddress),
  amount: z.string().regex(/^\d+$/),                    // base units, as string
  chainId: z.number().int().positive(),
  expiresAt: z.number().int().positive(),               // unix seconds
});
export type PaymentTerms = z.infer<typeof PaymentTerms>;

export const SignedTerms = z.object({
  terms: PaymentTerms,
  signer: z.string().refine(isAddress),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
});
export type SignedTerms = z.infer<typeof SignedTerms>;

/** Canonical encoding: fixed key order so hashes are stable across implementations. */
export function canonicalTerms(t: PaymentTerms): string {
  return JSON.stringify([t.version, t.termsId, t.seller, t.resource, t.payTo.toLowerCase(), t.asset.toLowerCase(), t.amount, t.chainId, t.expiresAt]);
}
export const termsHash = (t: PaymentTerms): Hex => keccak256(toHex(canonicalTerms(t)));

export async function signTerms(terms: PaymentTerms, sellerKey: Hex): Promise<SignedTerms> {
  const account = privateKeyToAccount(sellerKey);
  const signature = await account.signMessage({ message: { raw: termsHash(terms) } });
  return { terms, signer: account.address, signature };
}

export async function verifyTerms(s: SignedTerms): Promise<boolean> {
  return verifyMessage({ address: s.signer as Address, message: { raw: termsHash(s.terms) }, signature: s.signature as Hex });
}
