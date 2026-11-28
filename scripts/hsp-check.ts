// Checks whether this machine (or the HSP_PROXY tunnel) can reach the HSP Agentic Payment server.
import { McpClient, proxiedFetch } from "@tollgate/hsp";

const url = process.env.HSP_MCP_URL ?? "https://mcp-qa.hashkeymerchant.com/";
const f = proxiedFetch() ?? fetch;
const ip = await (await f("https://api.ipify.org")).text().catch(() => "unknown");
console.log(`HSP server: ${url}\nleaving from IP: ${ip}${process.env.HSP_PROXY ? ` (via ${process.env.HSP_PROXY})` : " (direct)"}`);
try {
  const mcp = new McpClient(url);
  await mcp.initialize();
  console.log(`ACCESS OK: ${mcp.tools.size} tools: ${[...mcp.tools.keys()].join(", ")}`);
} catch (e) {
  console.log(`NO ACCESS: ${(e as Error).message}`);
  process.exitCode = 1;
}
