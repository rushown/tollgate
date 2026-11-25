import { z } from "zod";
import { isAddress, type Hex } from "viem";

/** Env values are parsed once, validated, and never logged. Fail fast on bad config. */
const address = z.string().refine((v) => isAddress(v), "invalid address");
const privateKey = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "private key must be 0x + 64 hex chars").transform((v) => v as Hex);
const csv = z.string().default("").transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));
const decimal = z.string().regex(/^\d+(\.\d+)?$/);
/** Blank values in .env ("KEY=   # comment") mean "not set". */
const opt = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), t.optional());

type Resolved = { PAY_CHAIN_ID: number; PAY_RPC_URL: string };

export const BaseEnv = z.object({
  NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  HSK_RPC_URL: z.string().url(),
  HSK_CHAIN_ID: z.coerce.number().int().positive(),
  SETTLEMENT_ASSET: address,
  ASSET_DECIMALS: z.coerce.number().int().min(0).max(18).default(6),
  TOKEN_NAME: z.string().default("USD Coin"),       // EIP-712 domain name of the token (check token contract)
  TOKEN_VERSION: z.string().default("2"),
  HSP_MODE: z.enum(["mock", "live", "agentic"]).default("mock"),
  // Chain the payment settles on (HSP Agentic Payment QA runs on testnets like Base Sepolia). Defaults to HSK Chain.
  PAY_CHAIN_ID: z.coerce.number().int().positive().optional(),
  PAY_RPC_URL: opt(z.string().url()),
  HSP_MCP_URL: z.string().url().default("https://mcp-qa.hashkeymerchant.com/"),
  HSP_MERCHANT_NAME: z.string().default("Tollgate"),   // team name registered with HSP (payment attribution)
  HSP_SETTLE_AT: z.enum(["payment-included", "payment-safe", "payment-finalized"]).default("payment-included"),
  DATA_DIR: z.string().default("data"),
});

export const SellerEnv = BaseEnv.extend({
  SELLER_PORT: z.coerce.number().int().default(8787),
  SELLER_PUBLIC_URL: opt(z.string().url()),
  SELLER_PRIVATE_KEY: privateKey,
  SELLER_PAYTO: address,
  SELLER_PRICE: decimal,
  RWA_LENS_URL: z.string().url().default("http://localhost:8080"),
  HSP_BASE_URL: opt(z.string().url()),
  HSP_APP_KEY: opt(z.string()),
  HSP_APP_SECRET: opt(z.string()),            // request + webhook HMAC secret
  HSP_MERCHANT_PRIVATE_KEY: opt(z.string()),  // ES256K key that signs Cart Mandates (0x + 64 hex)
  HSP_COIN: z.string().default("USDC"),
});

const BuyerBase = BaseEnv.extend({
  BUYER_PORT: z.coerce.number().int().default(8788),
  BUYER_PRIVATE_KEY: privateKey,
  BUYER_ALLOWED_SELLERS: csv,
  BUYER_ALLOWED_PAYTO: csv.pipe(z.array(address)),
  BUYER_MAX_PER_TX: decimal,
  BUYER_MAX_PER_DAY: decimal,
  BUYER_ADMIN_TOKEN: z.string().min(16, "BUYER_ADMIN_TOKEN must be >= 16 chars"),
  SPEND_POLICY_ADDRESS: z.union([address, z.literal("")]).default(""),
  DECIDER: z.enum(["llm", "rules"]).default("llm"),
  BUYER_MAX_FEE_BPS: z.coerce.number().int().min(0).max(500).default(100), // HSP may quote a little above the price (USD rate)
  ANTHROPIC_API_KEY: z.string().default(""),
});
export const BuyerEnv = BuyerBase
  .refine((c) => c.DECIDER === "rules" || c.ANTHROPIC_API_KEY.length > 0, { message: "ANTHROPIC_API_KEY required when DECIDER=llm", path: ["ANTHROPIC_API_KEY"] })
  .refine((c) => !(c.DECIDER === "rules" && c.NETWORK === "mainnet"), { message: "DECIDER=rules not allowed on mainnet", path: ["DECIDER"] });

export type SellerConfig = z.infer<typeof SellerEnv> & Resolved;
export type BuyerConfig = z.infer<typeof BuyerEnv> & Resolved;

export function loadEnv<T extends z.ZodTypeAny>(schema: T, env = process.env): z.infer<T> & Resolved {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Only print field names + messages, never values (they may be secrets).
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  const cfg = parsed.data as z.infer<T> & { NETWORK: string; HSP_MODE: string; HSK_CHAIN_ID: number };
  if (cfg.NETWORK === "mainnet" && cfg.HSP_MODE === "mock") throw new Error("Refusing to run HSP_MODE=mock on mainnet");
  if ((cfg.NETWORK === "mainnet") !== (cfg.HSK_CHAIN_ID === 177)) throw new Error("NETWORK and HSK_CHAIN_ID disagree (mainnet = 177)");
  const c = cfg as unknown as { PAY_CHAIN_ID?: number; PAY_RPC_URL?: string; HSK_RPC_URL: string };
  c.PAY_CHAIN_ID ??= cfg.HSK_CHAIN_ID;
  c.PAY_RPC_URL ??= c.HSK_RPC_URL;
  return cfg as typeof cfg & { PAY_CHAIN_ID: number; PAY_RPC_URL: string };
}
