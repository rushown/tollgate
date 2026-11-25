import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * HSP webhook signature: header `X-Signature: t=<unix>,v1=<hex>` where
 * v1 = HMAC-SHA256(appSecret, `${t}.${rawBody}`), |now - t| <= 300 s.
 * Matches the official docs (hashkey-merchant.github.io docs/en/webhook.md).
 */
export function verifyHspWebhook(rawBody: string, header: string | undefined, appSecret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  if (!header || !appSecret) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.trim().split("=") as [string, string]));
  const t = Number(parts.t); const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1 || !/^[0-9a-f]+$/i.test(v1)) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const want = createHmac("sha256", appSecret).update(`${t}.${rawBody}`).digest();
  const got = Buffer.from(v1, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

export function signHspWebhookForTest(rawBody: string, appSecret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac("sha256", appSecret).update(`${t}.${rawBody}`).digest("hex")}`;
}
