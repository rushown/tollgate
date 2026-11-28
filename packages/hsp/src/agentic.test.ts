import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { verifyTypedData, type Hex } from "viem";
import { assertAuthorizationMatches, type PaymentTerms } from "@tollgate/shared";
import { AgenticHsp, prIdFor, splitPaymentId, normalizeTypedData, QuoteExpiredError } from "./agentic.js";
import { McpClient, unwrapEnvelope, toolPayload, HspToolError } from "./mcp.js";

const payer = privateKeyToAccount(("0x" + "11".repeat(32)) as Hex);
const SELLER = "0x58232CF98671Bc0Bd0E7aaA7cd6adE9EdB2E64A6";
const ATTACKER = "0x000000000000000000000000000000000000dEaD";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"; // Base Sepolia USDC
const TX = "0x9c11f686ddf2439793c5be56614d6a284e0fb54e37dae44d218c8689b5e544c3";

const terms = (): PaymentTerms => ({
  version: 1, termsId: ("0x" + "ab".repeat(32)) as Hex, seller: "http://localhost:8787", resource: "rwa/discounts",
  payTo: SELLER, asset: USDC, amount: "50000", chainId: 84532, expiresAt: Math.floor(Date.now() / 1000) + 300,
} as PaymentTerms);

type Tamper = Partial<{ orderPayTo: string; signTo: string; payloadTo: string; value: string; queryPr: string; status: string; sse: boolean;
  finalizeQuoteExpired: number; submit: "timeout" | "refuse"; quoteExpiresInMs: number; schemaFlowId: string }>;

/** Fake HSP Agentic Payment server: same tool names and reply shapes as the live QA server. */
function fakeHsp(tamper: Tamper = {}) {
  const calls: { tool: string; args: any }[] = [];
  let order: any;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const msg = JSON.parse(String(init.body));
    const reply = (result: unknown) => {
      const body = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result });
      return tamper.sse
        ? new Response(`event: message\ndata: ${body}\n\n`, { status: 200, headers: { "content-type": "text/event-stream", "mcp-session-id": "sess-1" } })
        : new Response(body, { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "sess-1" } });
    };
    if (!("id" in msg)) return new Response(null, { status: 202 });
    if (msg.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: {} });
    if (msg.method === "tools/list") return reply({ tools: ["create_order", "get_order", "prepare_payment", "finalize_payment", "submit_payment", "query_payment"].map((name) => ({ name, inputSchema: { type: "object", properties: name === "create_order" ? { merchant_name: { type: "string" }, pay_to: { type: "string" }, cart_mandate: { type: "string" } } : name === "get_order" && tamper.schemaFlowId ? { [tamper.schemaFlowId]: { type: "string" } } : undefined } })) });
    const { name, arguments: args } = msg.params; calls.push({ tool: name, args });
    const ok = (data: unknown) => reply({ content: [{ type: "text", text: JSON.stringify({ code: 0, msg: "success", data }) }] });
    const fail = (code: number, m: string) => reply({ isError: true, content: [{ type: "text", text: JSON.stringify({ code, msg: m }) }] });
    if (name === "create_order") {
      order = typeof args.cart_mandate === "string" ? JSON.parse(args.cart_mandate) : args.cart_mandate;
      return ok({ flow_id: "flow-123", payment_request_id: order.contents.payment_request.details.id, payment_url: "https://pay.example/flow/flow-123" });
    }
    if (name === "get_order") {
      const md = structuredClone(order.contents.payment_request.method_data[0].data);
      if (tamper.orderPayTo) md.pay_to = tamper.orderPayTo;
      return ok({ merchant_name: "Tollgate", payment_request_id: order.contents.payment_request.details.id, method_data: [md] });
    }
    if (name === "prepare_payment") {
      const message = { from: payer.address, to: tamper.signTo ?? SELLER, value: tamper.value ?? "50010", validAfter: "0", validBefore: String(Math.floor(Date.now() / 1000) + 3600), nonce: "0x" + "cd".repeat(32) };
      const eip712 = { domain: { chainId: "0x14a34", name: "USDC", verifyingContract: USDC, version: "2" }, primaryType: "TransferWithAuthorization",
        types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
          TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] }, message };
      const payment_payload = { x402Version: 2, accepted: { amount: message.value, asset: USDC, network: "eip155:84532", payTo: message.to, scheme: "exact" }, payload: { authorization: { ...message, to: tamper.payloadTo ?? message.to }, signature: "" } };
      const quote_expires_at = new Date(Date.now() + (tamper.quoteExpiresInMs ?? 600_000)).toISOString();
      if (tamper.quoteExpiresInMs !== undefined) tamper.quoteExpiresInMs = 600_000; // only the first quote is stale
      return ok({ eip712, payment_payload, payment_mandate_contents: { payment_mandate_id: "x" }, cart_hash: "e1", token_total_raw: message.value, quote_expires_at });
    }
    if (name === "finalize_payment") {
      if (tamper.finalizeQuoteExpired) { tamper.finalizeQuoteExpired--; return fail(30043, "quote expired"); }
      return ok({ payment_mandate_json: JSON.stringify({ signed: args.signature }) });
    }
    if (name === "submit_payment") {
      if (tamper.submit === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
      if (tamper.submit === "refuse") { tamper.status = "payment-required"; return fail(30001, "payment invalid"); }
      return ok({ status: "payment-submitted" });
    }
    if (name === "query_payment") return ok({ payment: { status: tamper.status ?? "payment-safe", tx_signature: TX, payment_request_id: tamper.queryPr ?? args.payment_request_id, to_pay_address: SELLER, payer_address: payer.address } });
    return reply({ isError: true, content: [{ type: "text", text: JSON.stringify({ code: 10003, msg: "no such tool" }) }] });
  }) as typeof fetch;
  const hsp = new AgenticHsp({ url: "https://mcp.example/", merchantName: "Tollgate", decimals: 6, mcp: new McpClient("https://mcp.example/", { fetchImpl }) });
  return { hsp, calls };
}

test("agentic HSP: full payment flow, signature verifies against HSP's typed data", async () => {
  for (const sse of [false, true]) {
    const { hsp, calls } = fakeHsp({ sse });
    const t = terms();
    const m = await hsp.createMandate(t, payer.address);
    assert.equal(m.typedData.domain.chainId, 84532); // hex "0x14a34" normalised
    assert.ok(!("EIP712Domain" in m.typedData.types));
    assertAuthorizationMatches(m.typedData, t, payer.address, undefined, 100); // 50010 vs 50000: within 1%
    const sig = await payer.signTypedData(m.typedData as any);
    assert.ok(await verifyTypedData({ address: payer.address, ...(m.typedData as any), signature: sig }));
    const pending = await hsp.executeMandate(m.mandateId, sig);
    assert.equal(pending.status, "pending");
    const rec = await hsp.getPayment(pending.paymentId, t);
    assert.equal(rec.status, "settled");
    assert.equal(rec.txHash, TX);
    assert.deepEqual(calls.map((c) => c.tool), ["create_order", "get_order", "prepare_payment", "finalize_payment", "submit_payment", "query_payment"]);
    const create = calls[0]!.args;
    assert.equal(typeof create.cart_mandate, "string"); // schema says string -> JSON-encoded
    assert.equal(JSON.parse(create.cart_mandate).contents.payment_request.details.id, prIdFor(t.termsId));
    assert.equal(splitPaymentId(pending.paymentId).prId, prIdFor(t.termsId));
    await assert.rejects(hsp.executeMandate(m.mandateId, sig), /unknown mandate/); // one signature, one submission
  }
});

test("agentic HSP: refuses when HSP's stored order pays someone else", async () => {
  const { hsp, calls } = fakeHsp({ orderPayTo: ATTACKER });
  await assert.rejects(hsp.createMandate(terms(), payer.address), /pay_to differs/);
  assert.ok(!calls.some((c) => c.tool === "prepare_payment"));
});

test("agentic HSP: typed data to an attacker is refused before signing", async () => {
  const { hsp } = fakeHsp({ signTo: ATTACKER });
  const t = terms();
  const m = await hsp.createMandate(t, payer.address);
  assert.throws(() => assertAuthorizationMatches(m.typedData, t, payer.address, undefined, 100), /recipient mismatch/);
});

test("agentic HSP: x402 payload that differs from the typed data is refused", async () => {
  const { hsp } = fakeHsp({ payloadTo: ATTACKER });
  await assert.rejects(hsp.createMandate(terms(), payer.address), /payment_payload to differs/);
});

test("agentic HSP: amount above the fee allowance (or below the price) is refused", async () => {
  const t = terms();
  for (const value of ["50600", "49999"]) {
    const { hsp } = fakeHsp({ value });
    const m = await hsp.createMandate(t, payer.address);
    assert.throws(() => assertAuthorizationMatches(m.typedData, t, payer.address, undefined, 100), /amount mismatch/);
  }
});

test("agentic HSP: payment for another payment_request_id or not yet settled is not settled", async () => {
  const t = terms(); const id = `flow-123~${prIdFor(t.termsId)}`;
  assert.equal((await fakeHsp({ queryPr: "TG-other" }).hsp.getPayment(id, t)).status, "failed");
  assert.equal((await fakeHsp({ status: "payment-processing" }).hsp.getPayment(id, t)).status, "pending");
  assert.equal((await fakeHsp({ status: "payment-failed" }).hsp.getPayment(id, t)).status, "failed");
});

test("MCP helpers: envelopes, tool errors, ids", () => {
  assert.deepEqual(unwrapEnvelope({ code: 0, msg: "success", data: { a: 1 } }), { a: 1 });
  assert.throws(() => unwrapEnvelope({ code: 30001, msg: "payment invalid" }), HspToolError);
  assert.throws(() => toolPayload({ isError: true, content: [{ type: "text", text: '{"code":10003,"msg":"not found"}' }] }), /10003/);
  assert.deepEqual(toolPayload({ structuredContent: { x: 1 } }), { x: 1 });
  assert.throws(() => splitPaymentId("no-separator"));
  assert.throws(() => splitPaymentId("a~b~c"));
  assert.throws(() => normalizeTypedData(undefined));
});

test("agentic HSP: stale quote is re-prepared before signing", async () => {
  const { hsp, calls } = fakeHsp({ quoteExpiresInMs: 5_000 });
  await hsp.createMandate(terms(), payer.address);
  assert.equal(calls.filter((c) => c.tool === "prepare_payment").length, 2);
});

test("agentic HSP: quote expired at finalize -> QuoteExpiredError, re-prepare, then pays once", async () => {
  const { hsp, calls } = fakeHsp({ finalizeQuoteExpired: 1 });
  const t = terms();
  let m = await hsp.createMandate(t, payer.address);
  await assert.rejects(hsp.executeMandate(m.mandateId, await payer.signTypedData(m.typedData as any)), QuoteExpiredError);
  m = await hsp.reprepare(m.mandateId);
  const rec = await hsp.executeMandate(m.mandateId, await payer.signTypedData(m.typedData as any));
  assert.equal(rec.status, "pending");
  assert.equal(calls.filter((c) => c.tool === "submit_payment").length, 1);
  await assert.rejects(hsp.reprepare(m.mandateId), /already submitted/); // never re-quote after a submission
});

test("agentic HSP: submit timeout is uncertain -> pending (poll, never resubmit)", async () => {
  const { hsp } = fakeHsp({ submit: "timeout" });
  const m = await hsp.createMandate(terms(), payer.address);
  const rec = await hsp.executeMandate(m.mandateId, await payer.signTypedData(m.typedData as any));
  assert.equal(rec.status, "pending");
  await assert.rejects(hsp.executeMandate(m.mandateId, "0x00"), /unknown mandate/);
});

test("agentic HSP: definite submit refusal on an unpaid order fails fast", async () => {
  const { hsp } = fakeHsp({ submit: "refuse" });
  const m = await hsp.createMandate(terms(), payer.address);
  await assert.rejects(hsp.executeMandate(m.mandateId, await payer.signTypedData(m.typedData as any)), /30001/);
});

test("agentic HSP: payment-timeout keeps polling (HSP is still processing)", async () => {
  const t = terms();
  assert.equal((await fakeHsp({ status: "payment-timeout" }).hsp.getPayment(`flow-123~${prIdFor(t.termsId)}`, t)).status, "pending");
});

test("MCP: a needed argument the live schema can't take is a loud error naming the live properties", async () => {
  const { hsp } = fakeHsp({ schemaFlowId: "order_ref" });
  await assert.rejects(hsp.createMandate(terms(), payer.address), /get_order: cannot map \[flow_id\].*order_ref/);
  const ok = fakeHsp({ schemaFlowId: "flowId" }); // camelCase is mapped
  await ok.hsp.createMandate(terms(), payer.address);
});
