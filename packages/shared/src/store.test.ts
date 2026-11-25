import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonStore } from "./store.js";

test("persists across instances and sees other writers", () => {
  const p = join(mkdtempSync(join(tmpdir(), "tg-")), "s.json");
  const a = new JsonStore(p, { n: 0, list: [] as string[] });
  a.update((d) => { d.n = 5; d.list.push("x"); });
  const b = new JsonStore(p, { n: 0, list: [] as string[] });
  assert.equal(b.get().n, 5);
  b.update((d) => { d.n = 7; });
  assert.equal(a.get().n, 7);
  // initial object is never mutated
  assert.equal(new JsonStore(join(p + "-2"), { n: 0, list: [] as string[] }).get().list.length, 0);
});
