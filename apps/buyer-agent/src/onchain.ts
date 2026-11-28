import { createPublicClient, createWalletClient, http, parseAbi, parseEventLogs, keccak256, toHex, toFunctionSelector, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { chainFor, type PaymentTerms } from "@tollgate/shared";

const POLICY_ABI = parseAbi([
  "function canSpend(address agent, address payee, uint256 amount) view returns (bool ok, bytes4 reason)",
  "function recordSpend(address payee, uint256 amount, bytes32 paymentRef, bytes32 termsId)",
  "function paused() view returns (bool)",
  "function limits(address) view returns (uint128 maxPerTx, uint128 maxPerDay)",
]);
const ERC20_ABI = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)", "function balanceOf(address) view returns (uint256)"]);

// Map the contract's custom-error selectors to readable reasons.
const REASONS: Record<string, string> = Object.fromEntries(
  ["IsPaused", "NoLimits", "PayeeNotAllowed", "OverPerTx", "OverDaily", "ZeroAmount"].map((n) => [toFunctionSelector(`${n}()`), n]),
);

export class Chain {
  readonly pub; readonly wallet;
  constructor(private account: PrivateKeyAccount, chainId: number, rpcUrl: string, private policy?: Address) {
    const chain = chainFor(chainId, rpcUrl);
    this.pub = createPublicClient({ chain, transport: http(rpcUrl, { timeout: 15_000 }) });
    this.wallet = createWalletClient({ chain, account, transport: http(rpcUrl, { timeout: 15_000 }) });
  }
  get hasPolicy() { return !!this.policy; }

  /** On-chain guardrail, checked BEFORE signing. */
  async canSpend(payee: string, amount: bigint): Promise<{ ok: boolean; reason?: string }> {
    if (!this.policy) return { ok: true };
    const [ok, reason] = await this.pub.readContract({ address: this.policy, abi: POLICY_ABI, functionName: "canSpend", args: [this.account.address, payee as Address, amount] });
    return ok ? { ok } : { ok, reason: `on-chain policy refused (${REASONS[reason] ?? reason})` };
  }

  /** Writes the payment into the on-chain audit trail; reverts if it breaks policy. */
  async recordSpend(t: PaymentTerms, paymentId: string): Promise<Hex | undefined> {
    if (!this.policy) return undefined;
    const hash = await this.wallet.writeContract({
      address: this.policy, abi: POLICY_ABI, functionName: "recordSpend",
      args: [t.payTo as Address, BigInt(t.amount), keccak256(toHex(paymentId)), t.termsId as Hex],
    });
    const r = await this.pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (r.status !== "success") throw new Error("recordSpend reverted");
    return hash;
  }

  async tokenBalance(asset: string): Promise<bigint> {
    return this.pub.readContract({ address: asset as Address, abi: ERC20_ABI, functionName: "balanceOf", args: [this.account.address] });
  }

  /** Independent proof of payment: the tx must contain Transfer(payer -> payTo, >= amount) on the right token. */
  async verifyTransfer(txHash: Hex, t: PaymentTerms, payer: string): Promise<void> {
    const r = await this.pub.waitForTransactionReceipt({ hash: txHash, timeout: 90_000 });
    if (r.status !== "success") throw new Error("payment tx failed on-chain");
    const logs = parseEventLogs({ abi: ERC20_ABI, logs: r.logs, eventName: "Transfer" });
    const hit = logs.find((l) => l.address.toLowerCase() === t.asset.toLowerCase()
      && l.args.from.toLowerCase() === payer.toLowerCase()
      && l.args.to.toLowerCase() === t.payTo.toLowerCase()
      && l.args.value >= BigInt(t.amount));
    if (!hit) throw new Error("no matching token transfer in payment tx");
  }
}
