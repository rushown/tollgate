import type { PaymentRecord } from "@tollgate/hsp";
import type { PaymentTerms } from "@tollgate/shared";

/**
 * The seller's only gate before releasing paid data. Pure function -> easy to test.
 * Every field the buyer could tamper with is checked against what WE issued.
 */
export function checkPayment(p: PaymentRecord, issued: PaymentTerms, nowSec = Math.floor(Date.now() / 1000)): string | null {
  if (p.status !== "settled") return `payment not settled (${p.status})`;
  if (p.termsId !== issued.termsId) return "payment is for different terms";
  if (p.payTo.toLowerCase() !== issued.payTo.toLowerCase()) return "wrong recipient";
  if (p.asset.toLowerCase() !== issued.asset.toLowerCase()) return "wrong asset";
  if (p.chainId !== issued.chainId) return "wrong chain";
  if (BigInt(p.amount) < BigInt(issued.amount)) return "underpaid";
  // Grace window: payment may settle shortly after terms expiry, not long after.
  if (nowSec > issued.expiresAt + 600) return "terms too old";
  return null;
}

/** Webhook amounts may arrive as base units ("50000") or human units ("0.05"). Accept only an exact match. */
export function amountMatches(got: string, wantBaseUnits: string, decimals: number): boolean {
  if (got === wantBaseUnits) return true;
  if (!/^\d+(\.\d+)?$/.test(got)) return false;
  const [i = "0", f = ""] = got.split(".");
  if (f.length > decimals) return false;
  return (BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0")).toString() === wantBaseUnits;
}
