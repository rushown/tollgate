// Checks whether this machine (or the HSP_PROXY tunnel) can reach the HSP Agentic Payment server, and that the server
// supports what we use: the tools, our payment chain and token. Saves the live tool schemas to data/hsp-tools.json.
import { writeFileSync, mkdirSync } from "node:fs";
import { McpClient, proxiedFetch } from "@tollgate/hsp";

const url = process.env.HSP_MCP_URL ?? "https://mcp-qa.hashkeymerchant.com/";
const payChain = Number(process.env.PAY_CHAIN_ID ?? process.env.HSK_CHAIN_ID ?? 0);
const asset = (process.env.SETTLEMENT_ASSET ?? "").toLowerCase();
const NEEDED = ["create_order", "get_order", "prepare_payment", "finalize_payment", "submit_payment", "query_payment"];

const f = proxiedFetch() ?? fetch;
const ip = await f("https://api.ipify.org", { signal: AbortSignal.timeout(10_000) }).then((r) => r.text()).catch(() => "unknown (is the tunnel up? npm run hsp-tunnel)");
console.log(`HSP server: ${url}\nleaving from IP: ${ip}${process.env.HSP_PROXY ? ` (via ${process.env.HSP_PROXY})` : " (direct)"}`);

const mcp = new McpClient(url);
try {
  await mcp.initialize();
} catch (e) {
  console.log(`NO ACCESS: ${(e as Error).message}`);
  process.exit(1);
}
console.log(`ACCESS OK: ${mcp.tools.size} tools`);
let problems = 0;
for (const t of NEEDED) {
  const tool = mcp.tools.get(t);
  if (!tool) { console.log(`  MISSING ${t}`); problems++; continue; }
  const props = Object.keys(tool.inputSchema?.properties ?? {});
  console.log(`  ${t}(${props.join(", ")})${tool.inputSchema?.required?.length ? `  required: ${tool.inputSchema.required.join(", ")}` : ""}`);
}
const extra = [...mcp.tools.keys()].filter((t) => !NEEDED.includes(t));
if (extra.length) console.log(`  also: ${extra.join(", ")}`);
mkdirSync("data", { recursive: true });
writeFileSync("data/hsp-tools.json", JSON.stringify([...mcp.tools.values()], null, 2));
console.log("  (full schemas saved to data/hsp-tools.json)");

if (mcp.tools.has("get_chain_config")) {
  const cfg = await mcp.call("get_chain_config", {}).catch((e) => { console.log(`  get_chain_config failed: ${(e as Error).message}`); return undefined; });
  if (cfg) {
    const text = JSON.stringify(cfg).toLowerCase();
    const chainOk = new RegExp(`"chain_?id":"?(${payChain}|0x${payChain.toString(16)})\\b`).test(text);
    const tokenOk = !asset || text.includes(asset);
    console.log(`  payment chain ${payChain}: ${chainOk ? "supported" : "NOT LISTED"}; token ${asset || "(unset)"}: ${tokenOk ? "supported" : "NOT LISTED"}`);
    if (!chainOk || !tokenOk) problems++;
    writeFileSync("data/hsp-chain-config.json", JSON.stringify(cfg, null, 2));
  }
}
console.log(problems ? `${problems} problem(s): see above` : "READY: run npm run go-live");
process.exitCode = problems ? 2 : 0;
