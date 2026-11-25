import { JsonStore } from "@tollgate/shared";

export interface Purchase { at: string; resource: string; amount: string; paymentId: string; txHash?: string; recordTx?: string }

/** Persistent buyer state — restarts can't reset the daily cap or forget paid terms. */
export function openState(dir: string) {
  return new JsonStore(`${dir}/buyer-state.json`, {
    day: "", spentToday: "0",
    seenTerms: [] as string[],
    paused: false,
    // Owner-adjustable limits (can only be LOWER than the env hard ceilings).
    maxPerTx: "" as string, maxPerDay: "" as string,
    purchases: [] as Purchase[],
  });
}
export type BuyerState = ReturnType<typeof openState>;

export function rollDay(st: BuyerState) {
  const today = new Date().toISOString().slice(0, 10);
  if (st.get().day !== today) st.update((s) => { s.day = today; s.spentToday = "0"; });
}
