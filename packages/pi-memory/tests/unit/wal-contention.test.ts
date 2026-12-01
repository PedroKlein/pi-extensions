import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { MemoryStore } from "../../src/store.js";

it("bounds real WAL internal waits across IMMEDIATE then EXCLUSIVE contention", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-memory-wal-"));
  const path = join(root, "memory.db");
  const holder = fork(fileURLToPath(new URL("../fixtures/wal-holder.mjs", import.meta.url)), [path], {
    cwd: root, execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  const exited = once(holder, "close");
  let output = "";
  holder.stderr!.on("data", (data) => { output += data; });
  let store: MemoryStore | undefined;
  try {
    const [ready] = await once(holder, "message", { signal: AbortSignal.timeout(5_000) });
    expect(ready).toEqual({ phase: "ready" });
    const promoted = once(holder, "message", { signal: AbortSignal.timeout(15_000) });
    const start = performance.now();
    holder.send({ phase: "start", delay: 3_500 });
    let failure: unknown;
    try { store = new MemoryStore(path); } catch (error) { failure = error; }
    const elapsed = performance.now() - start;
    const [exclusive] = await promoted;
    expect(exclusive).toEqual({ phase: "exclusive" });
    expect(failure).toMatchObject({ code: "ERR_SQLITE_ERROR", errcode: 5 });
    expect(elapsed).toBeGreaterThanOrEqual(4_800);
    // Reject another full busy_timeout after the 3.5-second lock promotion.
    expect(elapsed).toBeLessThan(7_000);
    console.info("WAL two-stage contention", { elapsedMs: Math.round(elapsed) });
    holder.send({ phase: "stop" });
    await exited;
    expect(holder.exitCode, output).toBe(0);
    store = new MemoryStore(path);
    store.setSemantic("pref.contention", "reopened after contention");
    expect(store.getSemantic("pref.contention")?.value).toBe("reopened after contention");
  } finally {
    store?.close();
    if (holder.exitCode === null && holder.signalCode === null) holder.kill("SIGKILL");
    await exited;
    rmSync(root, { recursive: true, force: true });
  }
}, 20_000);
