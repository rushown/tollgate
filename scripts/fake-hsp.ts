/**
 * Local stand-in for HashKey's HSP Agentic Payment MCP server, for full dress rehearsals (scripts/rehearse.sh).
 * Same tool names and reply shapes as the live QA server (see packages/hsp/src/agentic.test.ts), but it really
 * executes the signed EIP-3009 transferWithAuthorization on FAKE_HSP_RPC (an anvil fork), like HSP's Gateway does.
 *
 *   FAKE_HSP_PORT=8799 FAKE_HSP_RPC=http://127.0.0.1:8545 FAKE_HSP_RELAYER_KEY=0x.. node --import tsx scripts/fake-hsp.ts
 *
 * Never point it at a real network with a funded key: it is a test tool and binds to 127.0.0.1 only.
 */
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createPublicClient, createWalletClient, http, parseAbi, parseSignature, type Hex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const PORT = Number(process.env.FAKE_HSP_PORT ?? 8799);
const RPC = process.env.FAKE_HSP_RPC ?? "http://127.0.0.1:8545";
const RELAYER = privateKeyToAccount((process.env.FAKE_HSP_RELAYER_KEY ?? "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80") as Hex); // anvil #0
const MERCHANT = process.env.FAKE_HSP_MERCHANT ?? "Tollgate";
const FEE_UNITS = BigInt(process.env.FAKE_HSP_FEE_UNITS ?? "0"); // HSP may quote slightly above the price
const TOKEN_NAME = process.env.TOKEN_NAME ?? "USDC";
const TOKEN_VERSION = process.env.TOKEN_VERSION ?? "2";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(RPC)) throw new Error("fake-hsp only executes on a local chain (anvil)");

const USDC_ABI = parseAbi(["function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)"]);
const pub = createPublicClient({ transport: http(RPC, { timeout: 20_000 }), pollingInterval: 500 });
const wallet = createWalletClient({ account: RELAYER, transport: http(RPC, { timeout: 20_000 }) });

interface Flow { order: any; prId: string; status: string; tx?: Hex; payer?: string; auth?: Record<string, string>; chainId?: number; asset?: Address }
const flows = new Map<string, Flow>();
// Argument schemas as the live server publishes them in tools/list (argument names per hsk-meter's live runs).
const str = { type: "string" }, obj = { type: ["object", "string"] };
const SCHEMAS: Record<string, Record<string, unknown>> = {
  create_order: { merchant_name: str, pay_to: str, cart_mandate: str },
  get_order: { flow_id: str },
  prepare_payment: { flow_id: str, payer: str, protocol: str },
  finalize_payment: { signature: str, payment_payload: obj, payment_mandate_contents: obj, cart_hash: str },
  submit_payment: { payment_mandate_json: str },
  query_payment: { flow_id: str, payment_request_id: str, expected_merchant_name: str },
};
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), "[fake-hsp]", ...a);

async function tool(name: string, args: any): Promise<{ code: number; msg: string; data?: unknown }> {
  if (name === "create_order") {
    const cm = typeof args.cart_mandate === "string" ? JSON.parse(args.cart_mandate) : args.cart_mandate;
    if (args.merchant_name !== MERCHANT) return { code: 10001, msg: "unknown merchant_name" };
    const prId = cm?.contents?.payment_request?.details?.id;
    if (!prId) return { code: 10001, msg: "cart_mandate.contents.payment_request.details.id required" };
    const flowId = "flow-" + randomBytes(8).toString("hex");
    flows.set(flowId, { order: cm, prId, status: "payment-required" });
    return { code: 0, msg: "success", data: { flow_id: flowId, payment_request_id: prId, payment_url: `http://127.0.0.1:${PORT}/pay/${flowId}` } };
  }
  const f = flows.get(String(args.flow_id ?? ""));
  if (name === "get_order") {
    if (!f) return { code: 10003, msg: "order not found" };
    return { code: 0, msg: "success", data: { merchant_name: MERCHANT, payment_request_id: f.prId, method_data: [f.order.contents.payment_request.method_data[0].data], status: f.status } };
  }
  if (name === "prepare_payment") {
    if (!f) return { code: 10003, msg: "order not found" };
    const md = f.order.contents.payment_request.method_data[0].data;
    const units = BigInt(Math.round(Number(f.order.contents.payment_request.details.total.amount.value) * 1e6)) + FEE_UNITS;
    const message = { from: args.payer, to: md.pay_to, value: units.toString(), validAfter: "0", validBefore: String(Math.floor(Date.now() / 1000) + 3600), nonce: "0x" + randomBytes(32).toString("hex") };
    const eip712 = {
      domain: { chainId: "0x" + Number(md.chain_id).toString(16), name: TOKEN_NAME, verifyingContract: md.contract_address, version: TOKEN_VERSION },
      primaryType: "TransferWithAuthorization",
      types: {
        EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
        TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }],
      },
      message,
    };
    Object.assign(f, { payer: args.payer, auth: message, chainId: Number(md.chain_id), asset: md.contract_address });
    const payment_payload = { x402Version: 2, accepted: { amount: message.value, asset: md.contract_address, network: `eip155:${md.chain_id}`, payTo: md.pay_to, scheme: "exact" }, payload: { authorization: message, signature: "" } };
    return { code: 0, msg: "success", data: { eip712, payment_payload, payment_mandate_contents: { payment_mandate_id: "pm-" + args.flow_id }, cart_hash: "0x" + randomBytes(32).toString("hex"), token_total_raw: message.value } };
  }
  if (name === "finalize_payment") {
    const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v) as any;
    const pp = json(args.payment_payload);
    const id = String(json(args.payment_mandate_contents)?.payment_mandate_id ?? "").replace(/^pm-/, "");
    return { code: 0, msg: "success", data: { payment_mandate_json: JSON.stringify({ flow_id: id, signature: args.signature, authorization: pp?.payload?.authorization }) } };
  }
  if (name === "submit_payment") {
    const pm = JSON.parse(String(args.payment_mandate_json));
    const fl = flows.get(pm.flow_id);
    if (!fl?.auth) return { code: 10003, msg: "order not found" };
    const a = pm.authorization ?? fl.auth;
    fl.status = "payment-submitted";
    try {
      const { v, r, s } = parseSignature(pm.signature as Hex);
      log(`submitting transferWithAuthorization ${a.from} -> ${a.to} value ${a.value}`);
      const hash = await wallet.writeContract({ chain: null, address: fl.asset!, abi: USDC_ABI, functionName: "transferWithAuthorization",
        args: [a.from, a.to, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, Number(v), r, s] });
      const rc = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
      fl.tx = hash; fl.status = rc.status === "success" ? "payment-included" : "payment-failed";
      log(`executed ${pm.flow_id}: ${fl.status} ${hash}`);
    } catch (e) { fl.status = "payment-failed"; log(`transfer failed: ${(e as Error).message.split("\n")[0]}`); }
    return { code: 0, msg: "success", data: { status: fl.status } };
  }
  if (name === "query_payment") {
    if (!f) return { code: 10003, msg: "payment not found" };
    if (args.expected_merchant_name && args.expected_merchant_name !== MERCHANT) return { code: 10001, msg: "merchant mismatch" };
    return { code: 0, msg: "success", data: { payment: { status: f.status, tx_signature: f.tx ?? null, payment_request_id: f.prId, to_pay_address: f.auth?.to, payer_address: f.payer, token_address: f.asset } } };
  }
  return { code: 10003, msg: `no such tool ${name}` };
}

createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on("end", async () => {
    let msg: any; try { msg = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
    const send = (result: unknown) => { res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "fake-session" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })); };
    if (!("id" in msg)) { res.writeHead(202).end(); return; }
    if (msg.method === "initialize") return send({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-hsp", version: "0" } });
    if (msg.method === "tools/list") return send({ tools: Object.entries(SCHEMAS).map(([name, props]) => ({ name, inputSchema: { type: "object", required: Object.keys(props), properties: props } })) });
    if (msg.method === "tools/call") {
      const { name, arguments: args } = msg.params ?? {};
      log(name);
      const out = await tool(name, args ?? {}).catch((e) => ({ code: 50000, msg: (e as Error).message }));
      return send({ isError: out.code !== 0, content: [{ type: "text", text: JSON.stringify(out) }] });
    }
    send({});
  });
}).listen(PORT, "127.0.0.1", () => log(`listening on http://127.0.0.1:${PORT}/ (executing on ${RPC} as ${RELAYER.address})`));
