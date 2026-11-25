import { getAddress, type Address, type Hex } from "viem";
import type { PaymentTerms } from "./terms.js";

/**
 * EIP-3009 `TransferWithAuthorization` — the standard gasless USDC authorization that
 * stablecoin payment gateways (HSP included, per public integrations) have payers sign.
 * The buyer NEVER signs typed data from the network without checking it with
 * `assertAuthorizationMatches` first.
 */
export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export interface TypedDataEnvelope {
  domain: { name?: string; version?: string; chainId?: number | string | bigint; verifyingContract?: string };
  types: Record<string, ReadonlyArray<{ name: string; type: string }>>;
  primaryType: string;
  message: Record<string, unknown>;
}

export function buildAuthorization(terms: PaymentTerms, from: Address, nonce: Hex, tokenName = "USD Coin", tokenVersion = "2"): TypedDataEnvelope {
  return {
    domain: { name: tokenName, version: tokenVersion, chainId: terms.chainId, verifyingContract: getAddress(terms.asset) },
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization",
    message: {
      from, to: getAddress(terms.payTo), value: terms.amount,
      validAfter: "0", validBefore: String(terms.expiresAt + 600), nonce,
    },
  };
}

const eq = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/** Throws unless the typed data moves exactly `terms.amount` of `terms.asset` from `payer` to `terms.payTo`. */
export function assertAuthorizationMatches(td: TypedDataEnvelope, terms: PaymentTerms, payer: string, nowSec = Math.floor(Date.now() / 1000), maxFeeBps = 0): void {
  const fail = (m: string) => { throw new Error(`refusing to sign: ${m}`); };
  if (td.primaryType !== "TransferWithAuthorization") fail(`unexpected primaryType ${td.primaryType}`);
  const fields = (td.types.TransferWithAuthorization ?? []).map((f) => `${f.name}:${f.type}`).join(",");
  const want = TRANSFER_WITH_AUTHORIZATION_TYPES.TransferWithAuthorization.map((f) => `${f.name}:${f.type}`).join(",");
  if (fields !== want) fail("unexpected type definition");
  if (Number(td.domain.chainId) !== terms.chainId) fail("chainId mismatch");
  if (!eq(td.domain.verifyingContract, terms.asset)) fail("token contract mismatch");
  const m = td.message;
  if (!eq(m.from, payer)) fail("from is not our wallet");
  if (!eq(m.to, terms.payTo)) fail("recipient mismatch");
  // HSP converts the USD price at a live rate, so it may ask for slightly more than the quoted amount: allow at most
  // maxFeeBps above it, never less than the price.
  let value: bigint; try { value = BigInt(String(m.value)); } catch { return fail("bad amount"); }
  const price = BigInt(terms.amount);
  if (value < price || value > price + (price * BigInt(maxFeeBps)) / 10_000n) fail("amount mismatch");
  const validBefore = Number(m.validBefore);
  if (!(validBefore > nowSec) || validBefore > nowSec + 3600 + 300) fail("validity window unreasonable");
  if (typeof m.nonce !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(m.nonce)) fail("bad nonce");
}
