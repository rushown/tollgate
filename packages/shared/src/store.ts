import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, statSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Tiny persistent JSON store with atomic writes (write tmp -> rename), so a crash
 * mid-write can't corrupt state and a restart can't reset spend caps or replay sets.
 * Bigints are stored as strings.
 */
export class JsonStore<T extends object> {
  private data: T;
  private mtime = 0;
  constructor(private path: string, private initial: T) {
    mkdirSync(dirname(path), { recursive: true });
    this.data = structuredClone(initial);
    this.reload();
  }
  /** Pick up writes from other processes (e.g. CLI + dashboard server sharing one state file). */
  private reload() {
    if (!existsSync(this.path)) return;
    const m = statSync(this.path).mtimeMs;
    if (m === this.mtime) return;
    this.data = { ...structuredClone(this.initial), ...JSON.parse(readFileSync(this.path, "utf8")) };
    this.mtime = m;
  }
  get(): T { this.reload(); return this.data; }
  /** Synchronous read-modify-write. Run only ONE buyer process for spending (the cap check + reserve is per-process serialized). */
  update(fn: (d: T) => void): T {
    this.reload();
    fn(this.data);
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
    this.mtime = statSync(this.path).mtimeMs;
    return this.data;
  }
}
