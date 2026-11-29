import { readFileSync, existsSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { streamSSE } from "hono/streaming";
import type Anthropic from "@anthropic-ai/sdk";
import { loadEnv, BuyerEnv } from "@tollgate/shared";
import { createBuyer } from "./core.js";
import { chat } from "./chat.js";

const cfg = loadEnv(BuyerEnv);
const buyer = createBuyer(cfg);
const seller = cfg.BUYER_ALLOWED_SELLERS[0] ?? "http://localhost:8787";
const EVENT_LOG = process.env.EVENT_LOG ?? "data/events.jsonl";
const html = readFileSync(fileURLToPath(new URL("../public/index.html", import.meta.url)), "utf8");
const rfqHtml = readFileSync(fileURLToPath(new URL("../public/rfq.html", import.meta.url)), "utf8");

const app = new Hono();
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'");
});

// Owner-only actions need the admin token (constant-time compare).
const tokenOk = (got?: string) => {
  const a = Buffer.from(got ?? ""), b = Buffer.from(cfg.BUYER_ADMIN_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
};
const requireAdmin = async (c: any, next: any) => (tokenOk(c.req.header("authorization")?.replace(/^Bearer /, "")) ? next() : c.json({ error: "unauthorized" }, 401));

app.get("/", (c) => c.html(html));
app.get("/rfq", (c) => c.html(rfqHtml)); // mocked institutional RFQ; settlement leg is real (via /api/buy)
app.get("/api/status", (c) => c.json(buyer.status()));
app.get("/api/catalog", async (c) => c.json(await buyer.listCatalog(seller)));

// Live event stream for the dashboard (tails the shared JSONL log).
app.get("/api/events", (c) => streamSSE(c, async (s) => {
  let pos = existsSync(EVENT_LOG) ? Math.max(0, statSync(EVENT_LOG).size - 20_000) : 0;
  let carry = "";
  while (!s.aborted) {
    if (existsSync(EVENT_LOG)) {
      const size = statSync(EVENT_LOG).size;
      if (size < pos) pos = 0;
      if (size > pos) {
        const fd = openSync(EVENT_LOG, "r"); const buf = Buffer.alloc(size - pos);
        readSync(fd, buf, 0, buf.length, pos); closeSync(fd); pos = size;
        const lines = (carry + buf.toString("utf8")).split("\n"); carry = lines.pop() ?? "";
        for (const line of lines) if (line.trim().startsWith("{")) await s.writeSSE({ data: line });
      }
    }
    await s.sleep(500);
  }
}));

app.post("/api/buy", requireAdmin, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  return c.json(await buyer.buy(seller, String(b.resource ?? ""), String(b.goal ?? "")));
});
app.post("/api/pause", requireAdmin, async (c) => c.json(buyer.setPaused(Boolean((await c.req.json().catch(() => ({}))).paused))));

// Single owner conversation, kept in memory and bounded.
let history: Anthropic.MessageParam[] = [];
app.post("/api/chat", requireAdmin, async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const text = String(b.message ?? "").slice(0, 2000);
  if (!text) return c.json({ error: "empty message" }, 400);
  if (cfg.DECIDER === "rules" && !cfg.ANTHROPIC_API_KEY) return c.json({ reply: "Chat needs ANTHROPIC_API_KEY.", actions: [] });
  try {
    const r = await chat(buyer, seller, history, text);
    // Append-only history; start fresh rather than cutting mid-conversation (keeps tool_use/tool_result pairs intact).
    history = r.messages.length > 60 ? [] : r.messages;
    return c.json({ reply: r.reply, actions: r.actions });
  } catch (e) { history = []; return c.json({ error: (e as Error).message }, 500); }
});
app.post("/api/chat/reset", requireAdmin, (c) => { history = []; return c.json({ ok: true }); });

serve({ fetch: app.fetch, port: cfg.BUYER_PORT, hostname: process.env.BIND_HOST ?? "127.0.0.1" }, () =>
  console.log(`buyer-agent dashboard on http://localhost:${cfg.BUYER_PORT} (wallet ${buyer.address}, HSP ${cfg.HSP_MODE})`));
