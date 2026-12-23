import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { claimTranscripts, ownerFile } from "./output-claim.ts";
import { processIdentity } from "./process-identity.ts";
import { untilOrHang } from "./hang-guard.ts";

const withDirectory = async (body: (dir: string) => Promise<void>) => {
  const dir = await mkdtemp(join(tmpdir(), "kgr-output-claim-"));
  try {
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
const owner = async (transcripts: string) => Bun.file(join(transcripts, ownerFile)).json();
const self = async () => ({ ...(await processIdentity(process.pid)), host: hostname() });
const leftover = async (dir: string) => {
  const transcripts = join(dir, "out.json.transcripts");
  await mkdir(join(transcripts, "snapshot"), { recursive: true });
  await writeFile(join(transcripts, "0-case.jsonl"), "partial\n");
  return transcripts;
};
const ended = async () => {
  const p = Bun.spawn(["true"]);
  await p.exited;
  return { pid: p.pid, birth: "Mon Jan  1 00:00:00 2024", host: hostname() };
};
// A claim's entries, with its run directory's unique name left out.
const layout = async (claim: string) => (await readdir(claim)).map((name) => (name.startsWith("run-") ? "run-*" : name)).sort();
const record = (transcripts: string, owner: unknown) =>
  writeFile(join(transcripts, ownerFile), typeof owner === "string" ? owner : JSON.stringify(owner));

test("a claim creates the transcripts directory with this process recorded as its owner", async () => {
  await withDirectory(async (dir) => {
    const claim = await claimTranscripts(join(dir, "out.json"));
    expect(claim.claim).toBe(join(dir, "out.json.transcripts"));
    expect(dirname(claim.transcripts)).toBe(claim.claim);
    expect(await owner(claim.claim)).toEqual(await self());
    expect(await layout(claim.claim)).toEqual([ownerFile, "run-*"]);
    expect(await readdir(claim.transcripts)).toEqual([]);
    expect(await readdir(dir)).toEqual(["out.json.transcripts"]);
  });
});

test("an interrupted run's transcripts are moved aside under that run's name, whatever the owner record says", async () => {
  const stopped = await ended();
  const owners: Array<[string, unknown, string]> = [
    ["no owner record, as a runner before the record left it", undefined, "unowned"],
    ["an unreadable owner record", "{", "unowned"],
    ["an owner that has exited", stopped, `${stopped.pid}-Mon-Jan-1-00-00-00-2024`],
    ["a reused process ID whose start time differs", { ...(await self()), birth: "Mon Jan  1 00:00:00 2024" }, `${process.pid}-Mon-Jan-1-00-00-00-2024`],
  ];
  for (const [name, previous, suffix] of owners)
    await withDirectory(async (dir) => {
      const transcripts = await leftover(dir);
      if (previous !== undefined) await record(transcripts, previous);
      const claim = await claimTranscripts(join(dir, "out.json"));
      const aside = `${transcripts}.interrupted-${suffix}`;
      expect(claim, name).toMatchObject({ claim: transcripts, setAside: aside });
      expect(await Bun.file(join(aside, "0-case.jsonl")).text(), name).toBe("partial\n");
      expect(await layout(transcripts), name).toEqual([ownerFile, "run-*"]);
      expect(await owner(transcripts), name).toEqual(await self());
      expect((await readdir(dir)).sort(), name).toEqual(["out.json.transcripts", `out.json.transcripts.interrupted-${suffix}`]);
    });
});

test("transcripts whose owner may still be running are refused and left as they are", async () => {
  const live: Array<[string, unknown, string]> = [
    ["a live process on this machine", await self(), `(process ${process.pid} on this machine)`],
    ["a process on another machine", { pid: 1, birth: "Mon Jan  1 00:00:00 2024", host: `${hostname()}-other` }, "(process 1 on another machine)"],
  ];
  for (const [name, previous, detail] of live)
    await withDirectory(async (dir) => {
      const transcripts = await leftover(dir);
      await record(transcripts, previous);
      await expect(claimTranscripts(join(dir, "out.json")), name).rejects.toThrow(`belongs to a run that is still going ${detail}`);
      expect((await readdir(transcripts)).sort(), name).toEqual(["0-case.jsonl", ownerFile, "snapshot"]);
      expect(await readdir(dir), name).toEqual(["out.json.transcripts"]);
    });
});

// Review CR-1: a claimant that judged a run stopped, then paused while another
// run moved that run's transcripts aside and claimed the path, must not move
// the new run's live directory.
test("a claimant that paused after judging a run stopped leaves the run that claimed the path meanwhile alone", async () => {
  await withDirectory(async (dir) => {
    const transcripts = await leftover(dir), stopped = await ended();
    await record(transcripts, stopped);
    let first: Awaited<ReturnType<typeof claimTranscripts>> | undefined;
    const late = claimTranscripts(join(dir, "out.json"), {
      afterOwnerRead: async () => {
        first ??= await claimTranscripts(join(dir, "out.json"));
      },
    });
    await expect(late).rejects.toThrow(`belongs to a run that is still going (process ${process.pid} on this machine)`);
    const aside = `${transcripts}.interrupted-${stopped.pid}-Mon-Jan-1-00-00-00-2024`;
    expect(first).toMatchObject({ claim: transcripts, setAside: aside });
    expect(await layout(transcripts)).toEqual([ownerFile, "run-*"]);
    expect(await Bun.file(join(aside, "0-case.jsonl")).text()).toBe("partial\n");
    expect((await readdir(dir)).sort()).toEqual(["out.json.transcripts", `out.json.transcripts.interrupted-${stopped.pid}-Mon-Jan-1-00-00-00-2024`]);
  });
});

// Review CR-2: a run can pass the runner's output check, then find the
// transcripts of a run that has since finished and written its output.
test("a stopped run's transcripts are kept when its output exists, and a claim is given back when output appears", async () => {
  await withDirectory(async (dir) => {
    const transcripts = await leftover(dir), output = join(dir, "out.json");
    await record(transcripts, await ended());
    await writeFile(output, "{}\n");
    await expect(claimTranscripts(output)).rejects.toThrow(`Evaluation output ${output} already exists`);
    expect((await readdir(transcripts)).sort()).toEqual(["0-case.jsonl", ownerFile, "snapshot"]);
    expect((await readdir(dir)).sort()).toEqual(["out.json", "out.json.transcripts"]);
  });
  await withDirectory(async (dir) => {
    const output = join(dir, "out.json");
    await writeFile(output, "{}\n");
    await expect(claimTranscripts(output)).rejects.toThrow(`Evaluation output ${output} already exists`);
    expect(await readdir(dir)).toEqual(["out.json"]);
  });
});

// Review round 2: while another claimant moves a stopped run's transcripts
// aside, the path is briefly empty; a missing owner record then must not make
// the directory that the other claimant installs next look unowned.
test("a claimant that finds the path empty while another moves a stopped run's transcripts looks again", async () => {
  await withDirectory(async (dir) => {
    const transcripts = await leftover(dir), stopped = await ended(), output = join(dir, "out.json");
    await record(transcripts, stopped);
    const aside = `${transcripts}.interrupted-${stopped.pid}-Mon-Jan-1-00-00-00-2024`;
    let moved = false, other: unknown;
    const first = await claimTranscripts(output, {
      beforeOwnerRead: async () => {
        if (!moved) await rename(transcripts, aside);
        moved = true;
      },
      afterOwnerRead: async () => {
        other ??= await claimTranscripts(output).catch((error: unknown) => error);
      },
    }).catch((error: unknown) => error);
    other ??= await claimTranscripts(output).catch((error: unknown) => error);
    expect([first, other].filter((claim) => !(claim instanceof Error)).map((claim) => (claim as { claim: string }).claim)).toEqual([transcripts]);
    expect(String([first, other].find((claim) => claim instanceof Error))).toContain("still going");
    expect((await readdir(dir)).sort()).toEqual(["out.json.transcripts", `out.json.transcripts.interrupted-${stopped.pid}-Mon-Jan-1-00-00-00-2024`]);
    expect(await Bun.file(join(aside, "0-case.jsonl")).text()).toBe("partial\n");
  });
});

// Review round 3: a runner killed on its own can leave a process it started,
// such as a delegated worker, which later opens a file under the path it was
// given. That path names the stopped run's own directory, which the rerun has
// moved aside, so the write fails instead of landing in the rerun's files.
test("a process that outlived a stopped run cannot write into the next run's transcripts", async () => {
  await withDirectory(async (dir) => {
    const output = join(dir, "out.json");
    const stopped = await claimTranscripts(output);
    const late = join(stopped.transcripts, "0-case.jsonl.worker.jsonl");
    await record(stopped.claim, await ended());
    const next = await claimTranscripts(output);
    expect(next.claim).toBe(stopped.claim);
    expect(next.transcripts).not.toBe(stopped.transcripts);
    await expect(open(late, "wx")).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readdir(next.transcripts)).toEqual([]);
    expect(await readdir(join(next.setAside!, basename(stopped.transcripts)))).toEqual([]);
  });
});

test("of two runs claiming the same leftover at once, one takes it and the other is refused", async () => {
  await withDirectory(async (dir) => {
    await leftover(dir);
    const claims = await Promise.allSettled([claimTranscripts(join(dir, "out.json")), claimTranscripts(join(dir, "out.json"))]);
    expect(claims.filter((c) => c.status === "fulfilled")).toHaveLength(1);
    const refused = claims.find((c) => c.status === "rejected") as PromiseRejectedResult;
    expect(String(refused.reason)).toContain("still going");
    expect((await readdir(dir)).filter((name) => name.includes(".claim-"))).toEqual([]);
  });
});

// The runner itself: a run killed before its first checkpoint, while a fake CLI
// holds it in preflight, no longer blocks the next run with the same --output.
test("a rerun with the same --output works after a run was killed before its first checkpoint", async () => {
  await withDirectory(async (dir) => {
    const hang = join(dir, "hang.sh"), fail = join(dir, "fail.sh");
    const started = join(dir, "started");
    await writeFile(hang, `#!/bin/sh\n: > '${started}'\nexec sleep 600\n`);
    await writeFile(fail, "#!/bin/sh\nexit 1\n");
    await chmod(hang, 0o755);
    await chmod(fail, 0o755);
    const output = join(dir, "results", "out.json"), transcripts = `${output}.transcripts`;
    // The fake CLIs make no model calls, so the runner's refusal of live runs in CI does not apply.
    const env: Record<string, string | undefined> = { ...process.env };
    delete env.CI;
    delete env.GITHUB_ACTIONS;
    const run = (cli: string, detached = false) =>
      Bun.spawn(
        [process.execPath, "run", resolve(import.meta.dir, "run.ts"), "--model", "claude:probe", "--case", "prompting-settled-implementation", "--output", output],
        { cwd: resolve(import.meta.dir, ".."), detached, stdout: "pipe", stderr: "pipe", env: { ...env, KGR_PROVIDER_PROXY: "0", KGR_CLAUDE_BIN: cli, KGR_CODEX_BIN: cli } },
      );
    const first = run(hang, true);
    try {
      // The fake CLI marks its start, so the first run is in preflight.
      await untilOrHang(async () => {
        if (first.exitCode !== null) throw new Error(`the first run exited before preflight: ${await new Response(first.stderr).text()}`);
        return Bun.file(started).exists();
      }, "the first run reaching preflight", 100);
      const concurrent = run(fail);
      expect(await concurrent.exited).toBe(1);
      expect(await new Response(concurrent.stderr).text()).toContain(`belongs to a run that is still going (process ${first.pid} on this machine)`);
    } finally {
      try {
        process.kill(-first.pid, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
      await first.exited;
    }
    expect(await Bun.file(output).exists()).toBeFalse();
    const rerun = run(fail);
    const [stdout, stderr, code] = await Promise.all([new Response(rerun.stdout).text(), new Response(rerun.stderr).text(), rerun.exited]);
    // The fake CLI is unavailable, so the run stops before it starts a case.
    expect(code).toBe(1);
    expect(stderr).toContain("claude:probe cannot run: claude version check failed");
    expect(stdout).toContain(`Moved the transcripts of an interrupted run without results to ${transcripts}.interrupted-`);
    expect(await Bun.file(output).exists()).toBeFalse();
    const aside = (await readdir(dirname(output))).filter((name) => name.startsWith("out.json.transcripts.interrupted-"));
    expect(aside).toHaveLength(1);
    expect((await owner(join(dirname(output), aside[0]!))).pid).toBe(first.pid);
    expect((await owner(transcripts)).pid).toBe(rerun.pid);
  });
});

test("a run cancelled while a model is being asked says so, not that the model cannot run", async () => {
  await withDirectory(async (dir) => {
    const cli = join(dir, "cli.sh"), asked = join(dir, "asked");
    await writeFile(cli, `#!/bin/sh
case "$*" in
  *--version*) echo 9.9.9 ;;
  *auth*) echo '{"loggedIn":true,"authMethod":"claude.ai"}' ;;
  *) : > '${asked}'; exec sleep 600 ;;
esac
`);
    await chmod(cli, 0o755);
    const env: Record<string, string | undefined> = { ...process.env };
    delete env.CI;
    delete env.GITHUB_ACTIONS;
    const run = Bun.spawn(
      [process.execPath, "run", resolve(import.meta.dir, "run.ts"), "--model", "claude:opus", "--same-family-judge", "--case", "prompting-settled-implementation", "--output", join(dir, "out.json")],
      { cwd: resolve(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", env: { ...env, KGR_PROVIDER_PROXY: "0", KGR_CLAUDE_BIN: cli } },
    );
    await untilOrHang(() => Bun.file(asked).exists(), "the run asking its model", 100);
    run.kill("SIGTERM");
    const stderr = await new Response(run.stderr).text();
    expect(await run.exited).toBe(1);
    expect(stderr).toContain("Cancelled before a case started.");
    expect(stderr).not.toContain("cannot run");
  });
});
