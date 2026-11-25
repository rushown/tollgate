import type { SignedTerms } from "@tollgate/shared";

/**
 * Hard spending rules. These run BEFORE the LLM is asked and BEFORE anything is
 * signed. The LLM can only say "no" more often — it can never override these.
 */
export interface Policy {
  allowedSellers: string[];      // exact origins
  allowedPayTo: string[];        // lowercase addresses
  allowedAsset: string;          // lowercase address
  chainId: number;
  maxPerTx: bigint;              // base units
  maxPerDay: bigint;             // base units
}

export interface SpendState { day: string; spent: bigint; seenTerms: Set<string> }

export function checkPolicy(
  s: SignedTerms, requestedOrigin: string, p: Policy, st: SpendState, sigValid: boolean, nowSec = Math.floor(Date.now() / 1000),
): string | null {
  const t = s.terms;
  if (!sigValid) return "terms signature invalid";
  if (!p.allowedSellers.includes(requestedOrigin)) return "seller not allowlisted";
  if (t.seller !== requestedOrigin) return "terms issued for a different origin";
  if (!p.allowedPayTo.includes(t.payTo.toLowerCase())) return "payTo not allowlisted";
  if (s.signer.toLowerCase() !== t.payTo.toLowerCase() && !p.allowedPayTo.includes(s.signer.toLowerCase())) return "terms signer not trusted";
  if (t.asset.toLowerCase() !== p.allowedAsset) return "asset not allowed";
  if (t.chainId !== p.chainId) return "wrong chain";
  if (t.expiresAt <= nowSec) return "terms expired";
  if (t.expiresAt > nowSec + 3600) return "terms expiry unreasonably far";
  if (st.seenTerms.has(t.termsId)) return "terms already paid (replay)";
  const amt = BigInt(t.amount);
  if (amt <= 0n) return "non-positive amount";
  if (amt > p.maxPerTx) return "exceeds per-transaction cap";
  if (st.spent + amt > p.maxPerDay) return "exceeds daily cap";
  return null;
}
