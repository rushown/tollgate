import { defineChain } from "viem";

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

export function chainFor(chainId: number, rpcUrl: string) {
  const base = chainId === 177 ? hskMainnet : chainId === 133 ? hskTestnet : null;
  if (!base) throw new Error(`unsupported chainId ${chainId}`);
  return { ...base, rpcUrls: { default: { http: [rpcUrl] } } };
}

export const explorerTx = (chainId: number, tx: string) =>
  `${(chainId === 177 ? hskMainnet : hskTestnet).blockExplorers.default.url}/tx/${tx}`;
