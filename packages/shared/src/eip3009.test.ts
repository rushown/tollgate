import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAuthorization, assertAuthorizationMatches } from "./eip3009.js";
import type { PaymentTerms } from "./terms.js";

const terms: PaymentTerms = { version: 1, termsId: "0x" + "ab".repeat(32), seller: "http://x", resource: "r",
  payTo: "0x1111111111111111111111111111111111111111", asset: "0x2222222222222222222222222222222222222222",
  amount: "50000", chainId: 133, expiresAt: 2000 };
const payer = "0x3333333333333333333333333333333333333333";
const good = () => buildAuthorization(terms, payer, ("0x" + "11".repeat(32)) as `0x${string}`);

test("accepts matching authorization", () => assert.doesNotThrow(() => assertAuthorizationMatches(good(), terms, payer, 1500)));
test("rejects swapped recipient", () => { const t = good(); t.message.to = payer; assert.throws(() => assertAuthorizationMatches(t, terms, payer, 1500), /recipient/); });
test("rejects inflated amount", () => { const t = good(); t.message.value = "50001"; assert.throws(() => assertAuthorizationMatches(t, terms, payer, 1500), /amount/); });
test("rejects other token", () => { const t = good(); t.domain.verifyingContract = payer; assert.throws(() => assertAuthorizationMatches(t, terms, payer, 1500), /token/); });
test("rejects other chain", () => { const t = good(); t.domain.chainId = 177; assert.throws(() => assertAuthorizationMatches(t, terms, payer, 1500), /chainId/); });
test("rejects different primaryType (e.g. Permit)", () => { const t = good(); t.primaryType = "Permit"; assert.throws(() => assertAuthorizationMatches(t, terms, payer, 1500), /primaryType/); });
test("rejects long-lived authorization", () => { const t = good(); t.message.validBefore = String(1500 + 7200); assert.throws(() => assertAuthorizationMatches(t, terms, payer, 1500), /validity/); });
test("rejects already-expired authorization", () => assert.throws(() => assertAuthorizationMatches(good(), terms, payer, 99999), /validity/));
