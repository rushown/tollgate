import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPolicy, type Policy, type SpendState } from "./policy.js";
import type { SignedTerms } from "@tollgate/shared";

const PAY = "0x1111111111111111111111111111111111111111" as const;
const ASSET = "0x2222222222222222222222222222222222222222" as const;
const policy: Policy = { allowedSellers: ["http://localhost:8787"], allowedPayTo: [PAY], allowedAsset: ASSET, chainId: 133, maxPerTx: 100_000n, maxPerDay: 1_000_000n };
const fresh = (): SpendState => ({ day: "d", spent: 0n, seenTerms: new Set() });
const s = (o: Record<string, unknown> = {}): SignedTerms => ({
  signer: PAY, signature: "0x00",
  terms: { version: 1 as const, termsId: "0x" + "ab".repeat(32), seller: "http://localhost:8787", resource: "rwa/summary", payTo: PAY, asset: ASSET, amount: "50000", chainId: 133, expiresAt: 1000, ...o } as SignedTerms["terms"],
});
const run = (x = s(), st = fresh(), sig = true, origin = "http://localhost:8787") => checkPolicy(x, origin, policy, st, sig, 900);

test("happy path", () => assert.equal(run(), null));
test("bad signature", () => assert.match(run(s(), fresh(), false)!, /signature/));
test("unknown seller", () => assert.match(run(s(), fresh(), true, "http://evil.example")!, /seller/));
test("swapped payTo", () => assert.match(run(s({ payTo: "0x9999999999999999999999999999999999999999" }))!, /payTo/));
test("over per-tx cap", () => assert.match(run(s({ amount: "100001" }))!, /per-transaction/));
test("over daily cap", () => assert.match(run(s(), { ...fresh(), spent: 960_000n })!, /daily/));
test("expired", () => assert.match(run(s({ expiresAt: 899 }))!, /expired/));
test("replay", () => { const st = fresh(); st.seenTerms.add("0x" + "ab".repeat(32)); assert.match(run(s(), st)!, /replay/); });
test("wrong chain", () => assert.match(run(s({ chainId: 177 }))!, /chain/));
test("zero amount", () => assert.match(run(s({ amount: "0" }))!, /non-positive/));
