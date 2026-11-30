import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

/** Append-only event log the dashboard tails. Never put secrets or signatures' private inputs here. */
export type AgentEvent =
  | { kind: "request"; agent: string; resource: string }
  | { kind: "terms"; agent: string; termsId: string; amount: string; payTo: string }
  | { kind: "policy"; agent: string; ok: boolean; reason?: string }
  | { kind: "decision"; agent: string; buy: boolean; rationale: string }
  | { kind: "mandate"; agent: string; mandateId: string }
  | { kind: "settled"; agent: string; paymentId: string; txHash?: string }
  | { kind: "delivered"; agent: string; resource: string; recordTx?: string }
  | { kind: "error"; agent: string; message: string };

const LOG = process.env.EVENT_LOG ?? "data/events.jsonl";

export async function emit(e: AgentEvent): Promise<void> {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...e });
  console.log(line);
  await mkdir(dirname(LOG), { recursive: true });
  await appendFile(LOG, line + "\n");
}
