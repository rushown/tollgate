import { defineChain, createPublicClient, http, parseAbi, parseEventLogs, type Hex } from "viem";

// Verify against HashFans docs before mainnet. Testnet values cross-checked with a
// third-party HSP integration (dolepee/slaa): chain 133, RPC testnet.hsk.xyz.
export const hskTestnet = defineChain({
  id: 133, name: "HashKey Chain Testnet",
  nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet.hsk.xyz"] } },
  blockExplorers: { default: { name: "HSK Explorer", url: "https://testnet-explorer.hsk.xyz" } },
  testnet: true,
});

export const hskMainnet = defineChain({
  id: 177, name: "HashKey Chain",
  nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
  rpcUrls: { default: { http: ["https://mainnet.hsk.xyz"] } },
  blockExplorers: { default: { name: "HSK Explorer", url: "https://hashkey.blockscout.com" } },
});

const EXPLORERS: Record<number, string> = {
  133: "https://testnet-explorer.hsk.xyz", 177: "https://hashkey.blockscout.com",
  84532: "https://sepolia.basescan.org", 11155111: "https://sepolia.etherscan.io", 421614: "https://sepolia.arbiscan.io",
};

export function chainFor(chainId: number, rpcUrl: string) {
  const base = chainId === 177 ? hskMainnet : chainId === 133 ? hskTestnet
    : EXPLORERS[chainId] ? defineChain({ id: chainId, name: `chain ${chainId}`, nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } }, testnet: true })
    : null;
  if (!base) throw new Error(`unsupported chainId ${chainId}`);
  return { ...base, rpcUrls: { default: { http: [rpcUrl] } } };
}

export const explorerTx = (chainId: number, tx: string) => `${EXPLORERS[chainId] ?? EXPLORERS[133]}/tx/${tx}`;

const TRANSFER_ABI = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
/** Independent proof of payment: tx succeeded and moved >= amount of `asset` to `payTo` (from `payer` if given). */
export async function verifyTransferOnChain(chainId: number, rpcUrl: string, txHash: Hex, t: { asset: string; payTo: string; amount: string }, payer?: string): Promise<bigint> {
  const pub = createPublicClient({ chain: chainFor(chainId, rpcUrl), transport: http(rpcUrl, { timeout: 15_000 }) });
  const r = await pub.waitForTransactionReceipt({ hash: txHash, timeout: 90_000 });
  if (r.status !== "success") throw new Error("payment tx failed on-chain");
  const hit = parseEventLogs({ abi: TRANSFER_ABI, logs: r.logs, eventName: "Transfer" }).find((l) =>
    l.address.toLowerCase() === t.asset.toLowerCase() && l.args.to.toLowerCase() === t.payTo.toLowerCase()
    && (!payer || l.args.from.toLowerCase() === payer.toLowerCase()) && l.args.value >= BigInt(t.amount));
  if (!hit) throw new Error("no matching token transfer in payment tx");
  return hit.args.value;
}
