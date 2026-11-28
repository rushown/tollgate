import { JsonStore } from "@tollgate/shared";

export interface Purchase { at: string; resource: string; amount: string; paymentId: string; txHash?: string; recordTx?: string }
/** Submitted to HSP but not settled yet when we stopped waiting: finished (or dropped) on a later run. */
export interface PendingPurchase { at: string; sellerOrigin: string; resource: string; paymentId: string; terms: import("@tollgate/shared").PaymentTerms }

/** Persistent buyer state — restarts can't reset the daily cap or forget paid terms. */
export function openState(dir: string) {
  return new JsonStore(`${dir}/buyer-state.json`, {
    day: "", spentToday: "0",
    seenTerms: [] as string[],
    paused: false,
    // Owner-adjustable limits (can only be LOWER than the env hard ceilings).
    maxPerTx: "" as string, maxPerDay: "" as string,
    purchases: [] as Purchase[],
    pending: [] as PendingPurchase[],
  });
}
export type BuyerState = ReturnType<typeof openState>;

export function rollDay(st: BuyerState) {
  const today = new Date().toISOString().slice(0, 10);
  if (st.get().day !== today) st.update((s) => { s.day = today; s.spentToday = "0"; });
}
