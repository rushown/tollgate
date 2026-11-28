/**
 * Minimal MCP client (streamable HTTP, JSON-RPC 2.0) for HSP Agentic Payment, HashKey's official server for
 * hackathon teams (https://mcp-qa.hashkeymerchant.com/, IP-allowlisted). Supports initialize ->
 * notifications/initialized -> tools/list -> tools/call, JSON and SSE responses, and the Mcp-Session-Id header.
 * Every server reply is untrusted data: parsed and size-capped, never executed.
 */
import { socksDispatcher } from "fetch-socks";
import { fetch as undiciFetch } from "undici";
import { appendFileSync } from "node:fs";

const PROTOCOL_VERSION = "2025-06-18";

/** Names the live server has been seen to use for our logical argument names (besides snake/camel case). */
const ALIASES: Record<string, string[]> = {
  payer: ["payer", "payer_address", "payerAddress"],
  protocol: ["protocol", "payment_protocol", "paymentProtocol"],
};

/**
 * HSP_TRACE=path appends every MCP request and reply (JSON lines) to that file, so the first live run shows exactly
 * what the server sent. HSP holds the merchant keys, so nothing secret crosses this connection; the payer's
 * signature is masked anyway.
 */
function trace(dir: "->" | "<-", body: unknown) {
  const f = process.env.HSP_TRACE;
  if (!f) return;
  const mask = (k: string, v: unknown) => (k === "signature" && typeof v === "string" && v.length > 20 ? v.slice(0, 10) + "...(masked)" : v);
  try { appendFileSync(f, JSON.stringify({ ts: new Date().toISOString(), dir, body }, mask) + "\n", { mode: 0o600 }); } catch { /* tracing never breaks a payment */ }
}
const MAX_BODY = 2_000_000;

export class McpError extends Error {}

/**
 * HSP_PROXY=socks5://127.0.0.1:1080 sends HSP calls through a SOCKS5 proxy, e.g. an SSH tunnel to a server whose
 * fixed IP is on the HSP allowlist (`ssh -N -D 127.0.0.1:1080 user@server`). Only local proxies are accepted.
 */
export function proxiedFetch(proxy: string | undefined = process.env.HSP_PROXY): typeof fetch | undefined {
  if (!proxy) return undefined;
  const u = new URL(proxy);
  if (!["socks5:", "socks:"].includes(u.protocol)) throw new McpError("HSP_PROXY must be socks5://host:port");
  if (!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) throw new McpError("HSP_PROXY must be a local tunnel (127.0.0.1)");
  const dispatcher = socksDispatcher({ type: 5, host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port || 1080) });
  return ((url: string, init?: RequestInit) => undiciFetch(url, { ...(init as object), dispatcher } as never)) as unknown as typeof fetch;
}
/** tools/call returned isError, or the tool's {code,msg,data} envelope had a non-zero code. */
export class HspToolError extends McpError {
  constructor(readonly code: string, message: string) { super(`HSP ${code}: ${message}`); }
}

export interface McpTool { name: string; inputSchema?: { properties?: Record<string, { type?: string | string[] }>; required?: string[] } }

const OK_CODES = new Set(["0", "200", "success", "SUCCESS", "ok", "OK"]);
const ENVELOPE = new Set(["code", "msg", "message", "data", "success", "trace_id", "traceId", "request_id", "requestId", "error"]);

/** Strip a {code,msg,data} envelope; throw on a non-zero code. Other shapes pass through. */
export function unwrapEnvelope(p: unknown): Record<string, unknown> {
  if (p && typeof p === "object" && !Array.isArray(p) && "code" in p && Object.keys(p).every((k) => ENVELOPE.has(k))) {
    const e = p as Record<string, unknown>;
    if (OK_CODES.has(String(e.code)) && e.success !== false) {
      const d = e.data;
      return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : d == null ? {} : { value: d };
    }
    throw new HspToolError(String(e.code), String(e.msg ?? e.message ?? "").slice(0, 300));
  }
  return (p && typeof p === "object" && !Array.isArray(p) ? p : { value: p }) as Record<string, unknown>;
}

/** A tool result -> payload: structuredContent, else JSON-parsed text content. */
export function toolPayload(result: unknown): unknown {
  const r = (result ?? {}) as { structuredContent?: unknown; content?: { type?: string; text?: string }[]; isError?: boolean };
  let payload: unknown = r.structuredContent;
  if (payload === undefined) {
    const text = (r.content ?? []).filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("");
    try { payload = text ? JSON.parse(text) : {}; } catch { payload = { text: text.slice(0, 2000) }; }
  }
  if (r.isError) {
    const p = (payload ?? {}) as Record<string, unknown>;
    throw new HspToolError(String(p.code ?? "tool_error"), String(p.msg ?? p.message ?? p.text ?? "tool error").slice(0, 300));
  }
  return payload;
}

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

export class McpClient {
  private sessionId?: string;
  private nextId = 1;
  private initialized = false;
  tools = new Map<string, McpTool>();

  constructor(private url: string, private opts: { timeoutMs?: number; userAgent?: string; fetchImpl?: typeof fetch } = {}) {
    const u = new URL(url);
    if (u.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(u.hostname)) throw new McpError("MCP URL must be https");
    if (!this.opts.fetchImpl) this.opts = { ...this.opts, fetchImpl: proxiedFetch() };
  }

  private async post(msg: Record<string, unknown>, timeoutMs?: number): Promise<{ result?: unknown } | undefined> {
    const f = this.opts.fetchImpl ?? fetch;
    trace("->", msg);
    const res = await f(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream",
        "user-agent": this.opts.userAgent ?? "tollgate-agent/1.0",
        ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}),
      },
      body: JSON.stringify(msg), redirect: "error",
      signal: AbortSignal.timeout(timeoutMs ?? this.opts.timeoutMs ?? 30_000),
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid && /^[\x21-\x7e]{1,256}$/.test(sid)) this.sessionId = sid;
    if (res.status === 403) throw new McpError("HSP server refused this IP (403): is it on the QA allowlist?");
    if (res.status === 202 || !("id" in msg)) return undefined;
    if (!res.ok) throw new McpError(`MCP HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_BODY) throw new McpError("MCP response too large");
    trace("<-", { status: res.status, body: text.slice(0, 20_000) });
    const ctype = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    let reply: unknown;
    if (ctype === "text/event-stream") {
      // Pick the JSON-RPC response with our id out of the SSE stream (ignore notifications).
      for (const block of text.split(/\r?\n\r?\n/)) {
        const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (!data) continue;
        try { const m = JSON.parse(data); if (m && m.id === msg.id) { reply = m; break; } } catch { /* skip */ }
      }
      if (reply === undefined) throw new McpError("no response in SSE stream");
    } else {
      try { reply = JSON.parse(text); } catch { throw new McpError(`unexpected MCP reply (${ctype || "no content-type"})`); }
    }
    const r = reply as { error?: { code?: number; message?: string }; result?: unknown };
    if (r.error) throw new McpError(`MCP error ${r.error.code}: ${String(r.error.message ?? "").slice(0, 200)}`);
    return r;
  }

  private rpc(method: string, params: unknown, timeoutMs?: number) {
    return this.post({ jsonrpc: "2.0", id: this.nextId++, method, params }, timeoutMs).then((r) => r?.result);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.rpc("initialize", { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "tollgate", version: "1.0" } });
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    this.initialized = true;
    const list = (await this.rpc("tools/list", {})) as { tools?: McpTool[] } | undefined;
    for (const t of list?.tools ?? []) if (t && typeof t.name === "string") this.tools.set(t.name, t);
  }

  /** Map our snake_case argument names onto whatever the live schema calls them (snake or camel). */
  argsFor(tool: string, args: Record<string, unknown>, need: string[] = Object.keys(args)): Record<string, unknown> {
    const props = this.tools.get(tool)?.inputSchema?.properties;
    const out: Record<string, unknown> = {};
    const unmapped: string[] = [];
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined) continue;
      if (!props || !Object.keys(props).length) { out[k] = v; continue; }
      const name = [...(ALIASES[k] ?? [k]), k, camel(k)].find((n) => n in props);
      if (!name) { if (need.includes(k)) unmapped.push(k); continue; } // optional and the live schema doesn't take it
      const t = props[name]?.type; const types = Array.isArray(t) ? t : [t];
      out[name] = types.includes("string") && typeof v === "object" ? JSON.stringify(v)
        : types.includes("object") && typeof v === "string" && !types.includes("string") ? JSON.parse(v) : v;
    }
    const missing = (this.tools.get(tool)?.inputSchema?.required ?? []).filter((r) => !(r in out));
    if (unmapped.length || missing.length) {
      throw new McpError(`${tool}: cannot map [${unmapped.join(", ")}] / live schema requires [${missing.join(", ")}]; live properties: ${Object.keys(props ?? {}).slice(0, 20).join(", ")}`);
    }
    return out;
  }

  /** `need`: logical args that must reach the server (default: all given); others are dropped if the schema lacks them. */
  async call(tool: string, args: Record<string, unknown>, timeoutMs?: number, need?: string[]): Promise<Record<string, unknown>> {
    await this.initialize();
    if (this.tools.size && !this.tools.has(tool)) throw new McpError(`HSP server has no tool ${tool}`);
    const result = await this.rpc("tools/call", { name: tool, arguments: this.argsFor(tool, args, need) }, timeoutMs);
    return unwrapEnvelope(toolPayload(result));
  }
}

/** Breadth-first: the (sub)object that holds `key` (servers sometimes wrap results). */
export function containerWith(obj: unknown, key: string): Record<string, unknown> {
  let level: unknown[] = [obj];
  for (let d = 0; d < 4; d++) {
    const next: unknown[] = [];
    for (const o of level) {
      if (o && typeof o === "object" && !Array.isArray(o)) {
        if (key in o) return o as Record<string, unknown>;
        next.push(...Object.values(o).filter((v) => v && typeof v === "object" && !Array.isArray(v)));
      }
    }
    level = next;
  }
  return (obj ?? {}) as Record<string, unknown>;
}
