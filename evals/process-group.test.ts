import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ownedProcessGroup, requireGroupStopped, groupProcesses } from "./process-group.ts";
import { untilOrHang } from "./hang-guard.ts";
const receiptModule = resolve(import.meta.dir, "issue-receipt.ts");

test("resume rejects a live native group and admits a stopped isolated group", async () => {
  const p = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], { detached: true, stdout: "ignore", stderr: "ignore" });
  try {
    const group = await ownedProcessGroup(p.pid);
    await expect(requireGroupStopped(group)).rejects.toThrow("still live");
    process.kill(-p.pid, "SIGKILL"); await p.exited;
    await expect(requireGroupStopped(group)).resolves.toBeUndefined();
  } finally {
    try { process.kill(-p.pid, "SIGKILL"); } catch (e: any) { if (e.code !== "ESRCH") throw e; }
    await p.exited;
  }
});
test("leader death does not admit restart while an orphan remains in its group", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kgr-group-")), file = join(dir, "child.json");
  // The child writes its registration whole, so the file exists only once it parses.
  const code = `const {atomicJson}=await import(${JSON.stringify(receiptModule)}); const c=Bun.spawn([process.execPath,"-e","setInterval(()=>{},1000)"],{stdout:"ignore",stderr:"ignore"}); await atomicJson(${JSON.stringify(file)},{pid:c.pid});setInterval(()=>{},1000)`;
  const p = Bun.spawn([process.execPath, "-e", code], { detached: true, stdout: "ignore", stderr: "ignore" });
  try {
    const group = await ownedProcessGroup(p.pid);
    await untilOrHang(() => Bun.file(file).exists(), "the child's registration");
    const child = await Bun.file(file).json();
    p.kill("SIGKILL"); await p.exited;
    expect((await groupProcesses(group.group)).some(v => v.pid === child.pid)).toBe(true);
    await expect(requireGroupStopped(group)).rejects.toThrow("group has live");
    process.kill(-group.group, "SIGKILL");
    await untilOrHang(async () => !(await groupProcesses(group.group)).length, "the group stopping");
    await expect(requireGroupStopped(group)).resolves.toBeUndefined();
  } finally {
    try { process.kill(-p.pid, "SIGKILL"); } catch (e: any) { if (e.code !== "ESRCH") throw e; }
    await p.exited; await rm(dir, { recursive: true, force: true });
  }
});
