import type { Hex } from "viem";
import { MockHsp } from "./mock.js";
import { LiveHsp } from "./live.js";
import { SellerHspProxy } from "./proxy.js";
import { AgenticHsp } from "./agentic.js";
import type { HspClient, PaymentRecord } from "./types.js";
import type { PaymentTerms } from "@tollgate/shared";

export * from "./types.js";
export * from "./webhook.js";
export * from "./jwt.js";
export { MockHsp, LiveHsp, SellerHspProxy };
export * from "./agentic.js";
export * from "./mcp.js";
export { canonicalJson, signRequest, buildCartContents, buildPaymentMandate, mapHspPayment, unitsToDecimal, decimalToUnits, NETWORK_NAMES } from "./live.js";

/** Seller side: the merchant's own HSP client. */
export function createMerchantHsp(cfg: {
  HSP_MODE: "mock" | "live" | "agentic"; HSP_MCP_URL?: string; HSP_BASE_URL?: string; HSP_APP_KEY?: string; HSP_APP_SECRET?: string; HSP_MERCHANT_PRIVATE_KEY?: string;
  HSP_MERCHANT_NAME?: string; HSP_COIN?: string; HSP_SETTLE_AT?: "payment-included" | "payment-safe" | "payment-finalized";
  ASSET_DECIMALS?: number; TOKEN_NAME?: string; TOKEN_VERSION?: string;
}, lookup: (id: string) => PaymentRecord | undefined, termsLookup?: (id: string) => PaymentTerms | undefined): HspClient {
  if (cfg.HSP_MODE === "mock") return new MockHsp();
  if (cfg.HSP_MODE === "agentic") return new AgenticHsp({ url: cfg.HSP_MCP_URL ?? "https://mcp-qa.hashkeymerchant.com/", merchantName: cfg.HSP_MERCHANT_NAME ?? "Tollgate", decimals: cfg.ASSET_DECIMALS ?? 6, coin: cfg.HSP_COIN, settleAt: cfg.HSP_SETTLE_AT });
  const { HSP_BASE_URL, HSP_APP_KEY, HSP_APP_SECRET, HSP_MERCHANT_PRIVATE_KEY } = cfg;
  if (!HSP_BASE_URL || !HSP_APP_KEY || !HSP_APP_SECRET || !HSP_MERCHANT_PRIVATE_KEY) throw new Error("HSP live mode needs HSP_BASE_URL, HSP_APP_KEY, HSP_APP_SECRET, HSP_MERCHANT_PRIVATE_KEY");
  if (!/^0x[0-9a-fA-F]{64}$/.test(HSP_MERCHANT_PRIVATE_KEY)) throw new Error("HSP_MERCHANT_PRIVATE_KEY must be 0x + 64 hex (see scripts/merchant-key.ts)");
  return new LiveHsp({
    baseUrl: HSP_BASE_URL, appKey: HSP_APP_KEY, appSecret: HSP_APP_SECRET, merchantKey: HSP_MERCHANT_PRIVATE_KEY as Hex,
    webhookStoreLookup: lookup, termsLookup, merchantName: cfg.HSP_MERCHANT_NAME, coin: cfg.HSP_COIN, settleAt: cfg.HSP_SETTLE_AT,
    assetDecimals: cfg.ASSET_DECIMALS, tokenName: cfg.TOKEN_NAME, tokenVersion: cfg.TOKEN_VERSION,
  });
}
