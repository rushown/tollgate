import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyHspWebhook, signHspWebhookForTest } from "./webhook.js";

const body = JSON.stringify({ cart_mandate_id: "m1", status: "payment-finalized" });
test("valid signature", () => assert.ok(verifyHspWebhook(body, signHspWebhookForTest(body, "s", 1000), "s", 1000)));
test("wrong secret", () => assert.equal(verifyHspWebhook(body, signHspWebhookForTest(body, "x", 1000), "s", 1000), false));
test("tampered body", () => assert.equal(verifyHspWebhook(body + " ", signHspWebhookForTest(body, "s", 1000), "s", 1000), false));
test("stale timestamp", () => assert.equal(verifyHspWebhook(body, signHspWebhookForTest(body, "s", 1000), "s", 2000), false));
test("garbage header", () => assert.equal(verifyHspWebhook(body, "nonsense", "s", 1000), false));
