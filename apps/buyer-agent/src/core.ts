import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { SignedTerms, verifyTerms, toUnits, fromUnits, emit, assertAuthorizationMatches, explorerTx, type BuyerConfig } from "@tollgate/shared";
import { SellerHspProxy, AgenticHsp, QuoteExpiredError, type HspClient, type PaymentRecord } from "@tollgate/hsp";
import type { PaymentTerms } from "@tollgate/shared";
import { checkPolicy, type Policy } from "./policy.js";
import { decide } from "./decide.js";
import { Chain } from "./onchain.js";
import { openState, rollDay } from "./state.js";

const AGENT = "buyer";

export function createBuyer(cfg: BuyerConfig) {
  const account = privateKeyToAccount(cfg.BUYER_PRIVATE_KEY); // never logged
  const chain = new Chain(account, cfg.HSK_CHAIN_ID, cfg.HSK_RPC_URL, (cfg.SPEND_POLICY_ADDRESS || undefined) as `0x${string}` | undefined);
  // Payment may settle on another chain than the policy contract (HSP Agentic Payment QA runs on testnets like Base Sepolia).
  const payChain = cfg.PAY_CHAIN_ID === cfg.HSK_CHAIN_ID ? chain : new Chain(account, cfg.PAY_CHAIN_ID, cfg.PAY_RPC_URL);
  const agentic = cfg.HSP_MODE === "agentic"
    ? new AgenticHsp({ url: cfg.HSP_MCP_URL, merchantName: cfg.HSP_MERCHANT_NAME, decimals: cfg.ASSET_DECIMALS, settleAt: cfg.HSP_SETTLE_AT })
    : undefined;
  const st = openState(cfg.DATA_DIR);
  const ceilTx = toUnits(cfg.BUYER_MAX_PER_TX, cfg.ASSET_DECIMALS);
  const ceilDay = toUnits(cfg.BUYER_MAX_PER_DAY, cfg.ASSET_DECIMALS);
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  let inFlight = Promise.resolve() as Promise<unknown>; // serialize purchases: no cap races

  const limits = () => ({
    maxPerTx: st.get().maxPerTx ? min(BigInt(st.get().maxPerTx), ceilTx) : ceilTx,
    maxPerDay: st.get().maxPerDay ? min(BigInt(st.get().maxPerDay), ceilDay) : ceilDay,
  });
  const human = (u: bigint) => fromUnits(u, cfg.ASSET_DECIMALS);

  function status() {
    rollDay(st);
    const l = limits(); const s = st.get();
    return {
      wallet: account.address, network: cfg.NETWORK, chainId: cfg.HSK_CHAIN_ID, payChainId: cfg.PAY_CHAIN_ID, hsp: cfg.HSP_MODE, decimals: cfg.ASSET_DECIMALS,
      paused: s.paused, spentToday: human(BigInt(s.spentToday)),
      maxPerTx: human(l.maxPerTx), maxPerDay: human(l.maxPerDay),
      hardCeilings: { maxPerTx: cfg.BUYER_MAX_PER_TX, maxPerDay: cfg.BUYER_MAX_PER_DAY },
      onchainPolicy: cfg.SPEND_POLICY_ADDRESS || null,
      purchases: s.purchases.slice(-20),
    };
  }

  /** Owner control. Can only tighten below env ceilings — never loosen them. */
  function setLimits(maxPerTx?: string, maxPerDay?: string) {
    const parse = (v: string) => { if (!/^\d+(\.\d+)?$/.test(v)) throw new Error("bad amount"); return toUnits(v, cfg.ASSET_DECIMALS); };
    st.update((s) => {
      if (maxPerTx !== undefined) s.maxPerTx = min(parse(maxPerTx), ceilTx).toString();
      if (maxPerDay !== undefined) s.maxPerDay = min(parse(maxPerDay), ceilDay).toString();
    });
    return status();
  }
  const setPaused = (p: boolean) => { st.update((s) => { s.paused = p; }); return status(); };

  async function listCatalog(sellerOrigin: string) {
    if (!cfg.BUYER_ALLOWED_SELLERS.includes(sellerOrigin)) throw new Error("seller not allowlisted");
    const res = await fetch(`${sellerOrigin}/catalog`, { signal: AbortSignal.timeout(10_000), redirect: "error" });
    return res.json();
  }

  async function fetchJson(url: string, headers: Record<string, string> = {}) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000), redirect: "error" });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  }

  async function buyOnce(sellerOrigin: string, resource: string, goal: string) {
    rollDay(st);
    if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(resource)) return { refused: "bad resource id" };
    const url = `${sellerOrigin}/api/${resource}`;
    await emit({ kind: "request", agent: AGENT, resource });
    if (st.get().paused) {
      await emit({ kind: "policy", agent: AGENT, ok: false, reason: "agent is paused by owner" });
      return { refused: "agent is paused by owner" };
    }

    const first = await fetchJson(url);
    if (first.status === 200) return first.body;
    if (first.status !== 402) throw new Error(`seller returned ${first.status}`);
    const parsed = SignedTerms.safeParse(first.body.payment);
    if (!parsed.success) throw new Error("malformed payment terms");
    const signed = parsed.data; const t = signed.terms;
    if (t.resource !== resource) throw new Error("terms for a different resource");
    await emit({ kind: "terms", agent: AGENT, termsId: t.termsId, amount: t.amount, payTo: t.payTo });

    // 1) Hard rules (off-chain).
    const l = limits();
    const policy: Policy = {
      allowedSellers: cfg.BUYER_ALLOWED_SELLERS, allowedPayTo: cfg.BUYER_ALLOWED_PAYTO.map((a: string) => a.toLowerCase()),
      allowedAsset: cfg.SETTLEMENT_ASSET.toLowerCase(), chainId: cfg.PAY_CHAIN_ID, maxPerTx: l.maxPerTx, maxPerDay: l.maxPerDay,
    };
    let reason = checkPolicy(signed, sellerOrigin, policy,
      { day: st.get().day, spent: BigInt(st.get().spentToday), seenTerms: new Set(st.get().seenTerms) }, await verifyTerms(signed));
    // 2) Hard rules (on-chain), if a policy contract is configured.
    if (!reason) { const oc = await chain.canSpend(t.payTo, BigInt(t.amount)); if (!oc.ok) reason = oc.reason ?? "on-chain policy refused"; }
    await emit({ kind: "policy", agent: AGENT, ok: !reason, reason: reason ?? undefined });
    if (reason) return { refused: reason };

    // 3) Judgement: is it worth it? (LLM can only veto.)
    const d = cfg.DECIDER === "rules" ? { buy: true, rationale: "rules mode: policy passed" } : await decide(goal, {
      resource, description: String(first.body.description ?? resource).slice(0, 300),
      priceHuman: human(BigInt(t.amount)), budgetLeftHuman: human(l.maxPerDay - BigInt(st.get().spentToday)),
    });
    await emit({ kind: "decision", agent: AGENT, buy: d.buy, rationale: d.rationale });
    if (!d.buy) return { declined: d.rationale };

    // Reserve budget + burn terms BEFORE signing (conservative: a failed payment still counts until tomorrow).
    st.update((s) => { s.spentToday = (BigInt(s.spentToday) + BigInt(t.amount)).toString(); s.seenTerms.push(t.termsId); });

    // 4) HSP: mandate -> verify what we're asked to sign -> sign -> execute.
    // agentic: we (the payment agent) talk to HSP's official server directly; otherwise via the seller's merchant proxy,
    // derived from the allowlisted origin, never from the response.
    const hsp: HspClient = agentic ?? new SellerHspProxy(`${sellerOrigin}/hsp`, cfg.HSP_MODE as "mock" | "live");
    let mandate = await hsp.createMandate(t, account.address);
    let rec: PaymentRecord;
    for (let attempt = 1; ; attempt++) {
      assertAuthorizationMatches(mandate.typedData, t, account.address, undefined, agentic ? cfg.BUYER_MAX_FEE_BPS : 0);
      if (agentic) { // the Gateway would fail on-chain anyway; say why before signing anything
        const need = BigInt(String(mandate.typedData.message.value));
        const have = await payChain.tokenBalance(t.asset);
        if (have < need) throw new Error(`insufficient funds: buyer has ${human(have)} USDC on chain ${cfg.PAY_CHAIN_ID}, needs ${human(need)}`);
      }
      await emit({ kind: "mandate", agent: AGENT, mandateId: mandate.mandateId });
      const signature = await account.signTypedData(mandate.typedData as any) as Hex;
      try { rec = await hsp.executeMandate(mandate.mandateId, signature); break; }
      catch (e) {
        // Quote expired before anything was submitted: re-quote the same order and sign again (max 3 times).
        if (agentic && e instanceof QuoteExpiredError && attempt < 3) { mandate = await agentic.reprepare(mandate.mandateId); continue; }
        throw e;
      }
    }
    rec = await waitSettled(hsp, rec, t);
    if (rec.status === "pending") {
      // Submitted but not confirmed yet: keep it, and finish it on the next run. Never pay again for it.
      st.update((s) => { s.pending.push({ at: new Date().toISOString(), sellerOrigin, resource, paymentId: rec.paymentId, terms: t }); });
      await emit({ kind: "error", agent: AGENT, message: `payment ${rec.paymentId} still settling; will be redeemed on the next run` });
      return { pending: "payment submitted, still settling; it will be redeemed automatically", paymentId: rec.paymentId };
    }
    if (rec.status !== "settled") throw new Error(`payment ${rec.status}`);
    return finish(sellerOrigin, resource, t, rec);
  }

  /** Poll HSP until settled/failed (agentic: up to 10 min; HSP says confirmations can take minutes). */
  async function waitSettled(hsp: HspClient, rec: PaymentRecord, t: PaymentTerms): Promise<PaymentRecord> {
    for (let i = 0; rec.status === "pending" && i < (agentic ? 120 : 45); i++) {
      await new Promise((r) => setTimeout(r, agentic ? 5000 : 2000));
      const prev = rec;
      rec = await (agentic ? agentic.getPayment(rec.paymentId, t) : hsp.getPayment(rec.paymentId)).catch(() => prev);
    }
    return rec;
  }

  /** Earlier payments that were still settling: redeem the settled ones, drop failed or stale ones. */
  async function resumePending() {
    if (!agentic) return;
    for (const p of [...st.get().pending]) {
      const drop = () => st.update((s) => { s.pending = s.pending.filter((x) => x.paymentId !== p.paymentId); });
      const rec = await agentic.getPayment(p.paymentId, p.terms).catch(() => undefined);
      if (rec?.status === "settled") { drop(); await finish(p.sellerOrigin, p.resource, p.terms, rec).catch((e) => emit({ kind: "error", agent: AGENT, message: `resume ${p.paymentId}: ${(e as Error).message}` })); }
      else if (rec?.status === "failed" || Date.now() - Date.parse(p.at) > 3_600_000) drop();
    }
  }

  async function finish(sellerOrigin: string, resource: string, t: PaymentTerms, rec: PaymentRecord) {
    const url = `${sellerOrigin}/api/${resource}`;

    // 5) Don't take anyone's word for it: verify the transfer on-chain (live mode).
    if (cfg.HSP_MODE !== "mock") {
      if (!rec.txHash) throw new Error("settled without tx hash");
      await payChain.verifyTransfer(rec.txHash, t, account.address);
    }
    await emit({ kind: "settled", agent: AGENT, paymentId: rec.paymentId, txHash: rec.txHash });
    const recordTx = cfg.HSP_MODE !== "mock" ? await chain.recordSpend(t, rec.paymentId).catch((e) => { void emit({ kind: "error", agent: AGENT, message: `recordSpend: ${e.message}` }); return undefined; }) : undefined;

    // 6) Redeem.
    const paid = await fetchJson(url, { "x-payment-id": rec.paymentId, "x-terms-id": t.termsId });
    if (paid.status !== 200) throw new Error(`seller rejected payment: ${paid.body?.error}`);
    st.update((s) => { s.purchases.push({ at: new Date().toISOString(), resource, amount: human(BigInt(t.amount)), paymentId: rec.paymentId, txHash: rec.txHash, recordTx }); });
    await emit({ kind: "delivered", agent: AGENT, resource, recordTx });
    return { ...paid.body, explorer: rec.txHash && cfg.HSP_MODE !== "mock" ? explorerTx(cfg.PAY_CHAIN_ID, rec.txHash) : undefined, policyTx: recordTx ? explorerTx(cfg.HSK_CHAIN_ID, recordTx) : undefined };
  }

  function buy(sellerOrigin: string, resource: string, goal: string) {
    const run = inFlight.then(() => resumePending().catch(() => undefined)).then(() => buyOnce(sellerOrigin, resource, goal));
    inFlight = run.catch(() => undefined);
    return run.catch(async (e) => { await emit({ kind: "error", agent: AGENT, message: (e as Error).message }); return { error: (e as Error).message }; });
  }

  return { buy, status, setLimits, setPaused, listCatalog, address: account.address };
}
export type Buyer = ReturnType<typeof createBuyer>;
