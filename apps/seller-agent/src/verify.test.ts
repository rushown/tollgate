import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPayment } from "./verify.js";
import type { PaymentTerms } from "@tollgate/shared";

const terms: PaymentTerms = {
  version: 1 as const, termsId: "0x" + "ab".repeat(32), seller: "http://localhost:8787", resource: "rwa/summary",
  payTo: "0x1111111111111111111111111111111111111111", asset: "0x2222222222222222222222222222222222222222",
  amount: "50000", chainId: 133, expiresAt: 2_000_000_000,
};
const ok = { paymentId: "p", mandateId: "m", status: "settled" as const, payer: "0x3333333333333333333333333333333333333333",
  payTo: terms.payTo, asset: terms.asset, amount: "50000", chainId: 133, termsId: terms.termsId };

test("accepts exact payment", () => assert.equal(checkPayment(ok, terms, 1_999_999_999), null));
test("rejects underpayment", () => assert.equal(checkPayment({ ...ok, amount: "49999" }, terms, 1), "underpaid"));
test("rejects wrong recipient", () => assert.equal(checkPayment({ ...ok, payTo: ok.payer }, terms, 1), "wrong recipient"));
test("rejects payment for other terms", () => assert.match(checkPayment({ ...ok, termsId: "0x" + "cd".repeat(32) }, terms, 1)!, /different terms/));
test("rejects pending", () => assert.match(checkPayment({ ...ok, status: "pending" }, terms, 1)!, /not settled/));
test("rejects wrong chain", () => assert.equal(checkPayment({ ...ok, chainId: 177 }, terms, 1), "wrong chain"));

import { amountMatches } from "./verify.js";
test("amountMatches base units", () => assert.ok(amountMatches("50000", "50000", 6)));
test("amountMatches human units", () => assert.ok(amountMatches("0.05", "50000", 6)));
test("amountMatches rejects off-by-one", () => assert.equal(amountMatches("0.049999", "50000", 6), false));
test("amountMatches rejects junk", () => assert.equal(amountMatches("5e4", "50000", 6), false));
