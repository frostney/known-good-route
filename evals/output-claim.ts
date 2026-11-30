import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { observeProcess, processIdentity, type ProcessIdentity } from "./process-identity.ts";

export const ownerFile = "owner.json";
type Owner = ProcessIdentity & { host: string };

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;
const taken = (error: unknown) => ["EEXIST", "ENOTEMPTY"].includes(errorCode(error) ?? "");
const statOf = async (path: string) => {
  try {
    return await stat(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
};
const exists = async (path: string) => !!(await statOf(path));
export const outputExists = (output: string) =>
  new Error(`Evaluation output ${output} already exists; choose a new --output path to preserve evidence.`);

async function recordedOwner(directory: string): Promise<Owner | undefined> {
  try {
    const owner = JSON.parse(await readFile(join(directory, ownerFile), "utf8"));
    if (Number.isSafeInteger(owner?.pid) && typeof owner.birth === "string" && typeof owner.host === "string") return owner;
  } catch (error) {
    if (errorCode(error) !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  return undefined;
}

// The owner of the directory now at the path, read between two looks that see
// the same directory. Undefined when the path is empty or changed meanwhile,
// such as while another claimant moves a stopped run's transcripts aside: a
// missing owner record then says nothing about the directory that comes next.
async function claimAt(transcripts: string): Promise<{ owner: Owner | undefined } | undefined> {
  const before = await statOf(transcripts);
  if (!before) return undefined;
  const owner = await recordedOwner(transcripts);
  const after = await statOf(transcripts);
  if (!after || after.ino !== before.ino || after.dev !== before.dev) return undefined;
  return { owner };
}

// Whether the run that owns a transcripts directory may still be writing it. A
// directory with no readable owner comes from a runner that predates this
// record, and nothing is writing it.
async function ownerMayBeLive(owner: Owner | undefined) {
  if (!owner) return false;
  // A process on another machine cannot be observed from here.
  if (owner.host !== hostname()) return true;
  const observed = await observeProcess(owner.pid);
  return !!observed && !observed.terminal && observed.birth === owner.birth;
}

// The place an interrupted run's transcripts move to is named after that run,
// so only one claimant can move them: once they are there, a second claimant
// that judged the same run stopped finds the name taken, and looks again.
const asideFor = (transcripts: string, owner: Owner | undefined) =>
  `${transcripts}.interrupted-${owner ? `${owner.pid}-${owner.birth.replace(/[^0-9A-Za-z]+/g, "-")}` : "unowned"}`;

/**
 * Claims `<output>.transcripts` for this process. The directory appears with
 * its owner record already inside it, so another run never sees it unowned.
 * One left by a run that stopped before writing any output is moved aside, with
 * its contents, to `<output>.transcripts.interrupted-<that run>`. One whose
 * owner is still running is refused, and so is any claim once the output exists.
 *
 * The run writes into `transcripts`, a directory of its own inside the claim,
 * so a process the stopped run started and that outlived it, such as a
 * delegated worker, finds its directory gone rather than writing among the
 * next run's files.
 */
export async function claimTranscripts(
  output: string,
  hooks: { beforeOwnerRead?: () => Promise<void>; afterOwnerRead?: () => Promise<void> } = {},
) {
  const transcripts = `${output}.transcripts`;
  const owner: Owner = { ...(await processIdentity(process.pid)), host: hostname() };
  const id = randomUUID(), staging = `${transcripts}.claim-${id}`, run = `run-${id}`;
  await mkdir(join(staging, run), { recursive: true });
  await writeFile(join(staging, ownerFile), JSON.stringify(owner) + "\n", { flag: "wx" });
  let setAside: string | undefined;
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rename(staging, transcripts);
      } catch (error) {
        if (!taken(error)) throw error;
        await hooks.beforeOwnerRead?.();
        const claim = await claimAt(transcripts);
        if (!claim) continue;
        const existing = claim.owner;
        if (await ownerMayBeLive(existing))
          throw new Error(
            `${transcripts} belongs to a run that is still going (process ${existing!.pid} on ${existing!.host === owner.host ? "this machine" : "another machine"}); wait for it to finish or choose a new --output path.`,
          );
        await hooks.afterOwnerRead?.();
        // The owner has stopped, so whether it wrote output is settled: a run
        // that wrote any keeps its transcripts beside it.
        if (await exists(output)) throw outputExists(output);
        const aside = asideFor(transcripts, existing);
        try {
          await rename(transcripts, aside);
          setAside = aside;
        } catch (error) {
          // ENOENT: another claimant moved them first. Taken: they were moved
          // there before, so the directory is now another run's. Look again.
          if (errorCode(error) !== "ENOENT" && !taken(error)) throw error;
        }
        continue;
      }
      // Output written before this claim, by a run whose transcripts were
      // since removed, is still evidence: give the path back and refuse.
      if (await exists(output)) {
        await rm(transcripts, { recursive: true, force: true });
        throw outputExists(output);
      }
      return { claim: transcripts, transcripts: join(transcripts, run), ...(setAside ? { setAside } : {}) };
    }
    throw new Error(`${transcripts} kept changing while this run claimed it; choose a new --output path.`);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
