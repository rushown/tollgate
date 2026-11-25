import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { Hex } from "viem";
import type { PaymentTerms } from "@tollgate/shared";
import { buildAuthorization } from "@tollgate/shared";
import { canonicalJson, signRequest, buildCartContents, buildPaymentMandate, mapHspPayment, unitsToDecimal, decimalToUnits } from "./live.js";

// Examples copied from the official docs (hashkey-merchant.github.io docs/en/cart-mandate.md, appendix.md).
test("canonical JSON matches the docs' examples byte for byte", () => {
  assert.equal(canonicalJson({ merchant_name: "My Store", id: "cart-123", cart_expiry: "2024-03-01T12:00:00Z" }),
    '{"cart_expiry":"2024-03-01T12:00:00Z","id":"cart-123","merchant_name":"My Store"}');
  assert.equal(canonicalJson({ b: 2, a: 1, nested: { z: "last", m: "middle" } }), '{"a":1,"b":2,"nested":{"m":"middle","z":"last"}}');
  assert.equal(canonicalJson([{ b: 1, a: [3, 1] }]), '[{"a":[3,1],"b":1}]'); // arrays keep order
});

test("HMAC request signature follows the documented message format", () => {
  const body = { cart_mandate: { contents: { id: "X" } } };
  const bodyHash = createHash("sha256").update('{"cart_mandate":{"contents":{"id":"X"}}}').digest("hex");
  const msg = `POST\n/api/v1/merchant/orders\n\n${bodyHash}\n1709123456\na3f1b2c4d5e6`;
  assert.equal(signRequest("secret", "POST", "/api/v1/merchant/orders", "", body, 1709123456, "a3f1b2c4d5e6"),
    createHmac("sha256", "secret").update(msg).digest("hex"));
  const getMsg = "GET\n/api/v1/merchant/payments\ncart_mandate_id=ORDER-123\n\n1709123456\na3f1b2c4d5e6";
  assert.equal(signRequest("secret", "GET", "/api/v1/merchant/payments", "cart_mandate_id=ORDER-123", undefined, 1709123456, "a3f1b2c4d5e6"),
    createHmac("sha256", "secret").update(getMsg).digest("hex"));
});

test("HMAC signature matches the docs' own bash/openssl pipeline", () => {
  let openssl = true; try { execFileSync("openssl", ["version"]); } catch { openssl = false; }
  if (!openssl) return;
  const body = { a: 1 }; const raw = canonicalJson(body);
  const bodyHash = execFileSync("openssl", ["dgst", "-sha256", "-hex"], { input: raw }).toString().trim().split(" ").pop();
  const sig = execFileSync("openssl", ["dgst", "-sha256", "-hmac", "s3cr3t", "-hex"], { input: `POST\n/p\n\n${bodyHash}\n1\nn` }).toString().trim().split(" ").pop();
  assert.equal(signRequest("s3cr3t", "POST", "/p", "", body, 1, "n"), sig);
});

test("amount conversion is exact", () => {
  assert.equal(unitsToDecimal("50000", 6), "0.05");
  assert.equal(unitsToDecimal("1000000", 6), "1");
  assert.equal(unitsToDecimal("1", 6), "0.000001");
  assert.equal(decimalToUnits("0.05", 6), 50000n);
  assert.equal(decimalToUnits("0.050000", 6), 50000n);
  assert.throws(() => decimalToUnits("0.0000001", 6));
  assert.throws(() => decimalToUnits("5e4", 6));
});

const terms: PaymentTerms = {
  version: 1, termsId: ("0x" + "ab".repeat(32)) as Hex, seller: "http://localhost:8787", resource: "rwa/discounts",
  payTo: "0x99c12865b7e4e0cb8a708b448909b76aa1729afd", asset: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
  amount: "50000", chainId: 133, expiresAt: 1_900_000_000,
} as PaymentTerms;

test("cart contents satisfy the documented schema and amount rules", () => {
  const c = buildCartContents(terms, { cartMandateId: "C1", paymentRequestId: "P1" }, { merchantName: "Tollgate", decimals: 6, coin: "USDC" });
  assert.equal(c.id, "C1");
  assert.equal(c.payment_request.details.id, "P1");
  const m = c.payment_request.method_data[0]!;
  assert.equal(m.supported_methods, "https://www.x402.org/");
  assert.deepEqual(m.data, { x402Version: 2, network: "hashkey-testnet", chain_id: 133, contract_address: terms.asset, pay_to: terms.payTo, coin: "USDC" });
  const items = c.payment_request.details.display_items;
  assert.equal(items.reduce((s, i) => s + Number(i.amount.value), 0), Number(c.payment_request.details.total.amount.value)); // docs rule 1
  assert.equal(c.payment_request.details.total.amount.currency, "USD");
  assert.match(c.cart_expiry, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/); // RFC 3339
  assert.throws(() => buildCartContents({ ...terms, chainId: 999 }, { cartMandateId: "a", paymentRequestId: "b" }, { merchantName: "x", decimals: 6, coin: "USDC" }));
});

test("HSP payment records map to settled only with a tx hash and the right status", () => {
  const base = { payer_address: "0x1", to_pay_address: terms.payTo, token_address: terms.asset, chain: "eip155:133", product_amount: "0.05" };
  const tx = "0x" + "11".repeat(32);
  assert.equal(mapHspPayment({ ...base, status: "payment-included", tx_signature: tx }, "C1", terms, 6).status, "settled");
  assert.equal(mapHspPayment({ ...base, status: "payment-included", tx_signature: tx }, "C1", terms, 6, "payment-finalized").status, "pending");
  assert.equal(mapHspPayment({ ...base, status: "payment-finalized", tx_signature: tx }, "C1", terms, 6, "payment-safe").status, "settled");
  assert.equal(mapHspPayment({ ...base, status: "payment-finalized" }, "C1", terms, 6).status, "pending"); // no tx hash
  assert.equal(mapHspPayment({ ...base, status: "payment-processing", tx_signature: tx }, "C1", terms, 6).status, "pending");
  assert.equal(mapHspPayment({ ...base, status: "payment-failed" }, "C1", terms, 6).status, "failed");
  const r = mapHspPayment({ ...base, status: "payment-safe", tx_signature: tx, product_amount: "0.04", chain: "eip155:177" }, "C1", terms, 6);
  assert.equal(r.amount, "40000"); // real reported values flow through, so checkPayment() catches underpayment
  assert.equal(r.chainId, 177);
});

test("payment mandate binds the signed authorization and both hashes", () => {
  const payer = "0x1234567890abcdef1234567890abcdef12345678";
  const contents = buildCartContents(terms, { cartMandateId: "C1", paymentRequestId: "P1" }, { merchantName: "Tollgate", decimals: 6, coin: "USDC" });
  const typedData = buildAuthorization(terms, payer, ("0x" + "cd".repeat(32)) as Hex);
  const sig = ("0x" + "ee".repeat(65)) as Hex;
  const body = buildPaymentMandate({ mandate: { mandateId: "C1", terms, payer, typedData }, contents, flowId: "FLOW1", paymentRequestId: "P1" }, sig, "USD Coin", "2");
  assert.equal(body.flow_id, "FLOW1");
  const pmc = body.payment_mandate.payment_mandate_contents;
  assert.equal(pmc.payment_mandate_id, "P1");
  const payload = JSON.parse(Buffer.from(pmc.payment_response.details.payment_payload, "base64").toString());
  assert.equal(payload.payload.signature, sig);
  assert.equal(payload.payload.authorization.to.toLowerCase(), terms.payTo.toLowerCase());
  assert.equal(payload.payload.authorization.value, terms.amount);
  assert.equal(payload.accepted.network, "eip155:133");
  const [h, p, s] = body.payment_mandate.user_authorization.split(".");
  assert.equal(createHmac("sha256", Buffer.from(payer)).update(`${h}.${p}`).digest("base64url"), s);
  const claims = JSON.parse(Buffer.from(p!, "base64url").toString());
  assert.equal(claims.aud, "HashkeyMerchant");
  assert.equal(claims.transaction_data[0], createHash("sha256").update(canonicalJson(contents)).digest("hex"));
});

test("LiveHsp end to end against a fake gateway: signed order, pay-mandate, polled settlement", async () => {
  const { LiveHsp } = await import("./live.js");
  const { secp256k1 } = await import("@noble/curves/secp256k1");
  const { verifyEs256kJwt } = await import("./jwt.js");
  const mk = ("0x" + "42".repeat(32)) as Hex;
  const calls: { url: string; init: RequestInit }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const u = new URL(url);
    const ok = (data: unknown) => new Response(JSON.stringify({ code: 0, msg: "success", data }), { status: 200 });
    if (u.pathname === "/api/v1/merchant/orders") return ok({ payment_request_id: "P-X", payment_url: "https://pay.example/flow/FLOW-9", multi_pay: false });
    if (u.pathname === "/api/v1/payment/pay-mandate") return ok({});
    if (u.pathname === "/api/v1/merchant/payments") return ok([{ status: "payment-included", tx_signature: "0x" + "22".repeat(32), to_pay_address: terms.payTo, token_address: terms.asset, chain: "eip155:133", product_amount: "0.05", payer_address: "0xp" }]);
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  try {
    const hsp = new LiveHsp({ baseUrl: "https://gw.example", appKey: "ak_1", appSecret: "sec", merchantKey: mk, webhookStoreLookup: () => undefined });
    const live = { ...terms, expiresAt: Math.floor(Date.now() / 1000) + 300 };
    const m = await hsp.createMandate(live, "0x1234567890abcdef1234567890abcdef12345678");
    assert.equal(m.checkoutUrl, "https://pay.example/flow/FLOW-9");
    const order = calls[0]!; const h = order.init.headers as Record<string, string>;
    const body = JSON.parse(String(order.init.body));
    // headers + HMAC recomputed independently
    const msg = `POST\n/api/v1/merchant/orders\n\n${createHash("sha256").update(String(order.init.body)).digest("hex")}\n${h["X-Timestamp"]}\n${h["X-Nonce"]}`;
    assert.equal(h["X-App-Key"], "ak_1");
    assert.equal(h["X-Signature"], createHmac("sha256", "sec").update(msg).digest("hex"));
    // merchant JWT verifies with the merchant public key and commits to the contents
    const jwt = body.cart_mandate.merchant_authorization as string;
    assert.ok(verifyEs256kJwt(jwt, secp256k1.getPublicKey(mk.slice(2))));
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString());
    assert.equal(claims.aud, "HashkeyMerchant");
    assert.equal(claims.cart_hash, createHash("sha256").update(canonicalJson(body.cart_mandate.contents)).digest("hex"));
    const rec = await hsp.executeMandate(m.mandateId, ("0x" + "ee".repeat(65)) as Hex);
    assert.equal(rec.status, "pending");
    assert.equal(JSON.parse(String(calls[1]!.init.body)).flow_id, "FLOW-9");
    const settled = await hsp.getPayment(m.mandateId);
    assert.equal(settled.status, "settled");
    assert.equal(calls[2]!.url, `https://gw.example/api/v1/merchant/payments?cart_mandate_id=${encodeURIComponent(m.mandateId)}`);
  } finally { globalThis.fetch = realFetch; }
});
