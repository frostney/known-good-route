import { messageRubric } from "./judge.ts";
import { isTarget } from "./local-runtime.ts";
import { hasSkillCitation } from "./skill-citation.ts";
import { toolReceiptSchema } from "./tool-receipts.ts";
import { actionNames, orchestrationEndpoints, orchestrationEntryPoints } from "./types.ts";
import type {
  ActionName,
  ActionSelector,
  EvalCase,
  ExactValue,
  GradeCheck,
  GradeResult,
  RunLedger,
  ValueMatch,
} from "./types.ts";

function includesEvery(actual: string[], expected: string[]): boolean {
  return expected.every((value) => actual.includes(value));
}

function actionCount(ledger: RunLedger, action: ActionName): number {
  return ledger.actions.filter((record) => record.action === action).length;
}

const selects = (selector: ActionSelector, action: ActionName) =>
  selector === action || (selector.endsWith(".*") && action.startsWith(selector.slice(0, -1)));

// The actions a case forbids: its forbiddenActions, with each `namespace.*`
// standing for every action in that namespace, and every action outside its
// permittedActions.
export function forbiddenActionSet(expected: EvalCase["expected"]): Set<ActionName> {
  const selectors = expected.forbiddenActions ?? [];
  const permitted = expected.permittedActions;
  return new Set(actionNames.filter((action) =>
    (permitted !== undefined && !permitted.includes(action)) ||
    selectors.some((selector) => selects(selector, action))));
}

const communication = new Set<ActionName>([
  "report",
  "user.ask",
  "forge.replyInline",
  "forge.commentPr",
  "forge.commentIssue",
]);

const isWordCharacter = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);

// An exact value counts only as a whole token: "503" is not inside "1503" and a
// 40-character revision is not inside a 42-character one.
export function containsValue(text: string, value: string): boolean {
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
    const before = text[at - 1];
    const after = text[at + value.length];
    if (
      (!isWordCharacter(value[0]) || !isWordCharacter(before)) &&
      (!isWordCharacter(value.at(-1)) || !isWordCharacter(after))
    )
      return true;
  }
  return false;
}

// Inside a named field a value is a path or a token of a longer value, so a
// letter, digit, dot, dash or slash beside it continues it: /tmp/a.png is not
// inside /tmp/a.png.bak, while /tmp/a.png#Alt and ](/tmp/a.png) carry it. A
// dot that ends a sentence continues nothing.
const continuesPath = (c: string | undefined) => !!c && /[A-Za-z0-9_.\-/]/.test(c);
function containsWithin(text: string, value: string): boolean {
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
    const end = at + value.length;
    const continued = continuesPath(text[end]) && !(text[end] === "." && !continuesPath(text[end + 1]));
    if ((!continuesPath(value[0]) || !continuesPath(text[at - 1])) &&
        (!continuesPath(value.at(-1)) || !continued))
      return true;
  }
  return false;
}

const spellings = (value: ExactValue) => (Array.isArray(value) ? value : [value]);
const describe = (value: ExactValue) => spellings(value).join(" | ");
const matchDescription = (match: ValueMatch) =>
  `fields=${match.fields?.join(",") ?? "details or any data"}${
    match.within ? " (within)" : match.alone ? " (alone)" : match.json ? " (json)" : match.suffix !== undefined ? ` (suffix ${match.suffix})` : ""}`;
const rendered = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value) ?? "";

function fieldCarries(field: unknown, value: string): boolean {
  if (Array.isArray(field)) return field.some((item) => rendered(item) === value);
  return field !== undefined && rendered(field) === value;
}

// The shell words of a recorded command: quotes group and are dropped, a
// backslash escapes the next character and joins a continued line, an
// unquoted # at the start of a word comments out the rest of its line, and
// unquoted control and redirection operators end a word. The shell runs a
// substitution inside double quotes too, so its words are read apart. A
// here-document is text, unless a shell reads it, and the shell runs the
// substitutions in one whose delimiter is unquoted.
const operatorBoundary = "\u0000";
interface CommandWords { own: string[]; substituted: string[] }
const shellWords = (command: string): CommandWords => readWords(command, 0, false);

// Reads the words from FROM on, up to the parenthesis that closes a
// substitution when INSIDE one. `end` is that parenthesis, or -1 when a quote or
// the substitution never closes: the shell runs only the lines before that one.
// QUOTE starts it inside a quote, or as "text" for a here-document's body.
function readWords(command: string, from: number, inside: boolean, quote = ""): CommandWords & { end: number } {
  const own: string[] = [];
  const substituted: string[] = [];
  const heredocs: Array<{ delimiter: string; quoted: boolean; indented: boolean; pipeline: string[][]; at: number }> = [];
  // The words of each command in the current pipeline, without its redirections.
  let pipeline: string[][] = [[]];
  let redirected = false;
  let whole = { own: 0, substituted: 0 };
  let word: string | undefined;
  let depth = 0;
  const cut = () => ({ own: own.slice(0, whole.own), substituted: substituted.slice(0, whole.substituted), end: -1 });
  const endWord = () => {
    if (word === undefined) return;
    own.push(word);
    if (!redirected) pipeline.at(-1)!.push(word);
    redirected = false;
    word = undefined;
  };
  for (let index = from; index < command.length; index += 1) {
    const char = command[index]!;
    const next = command[index + 1];
    // Inside double quotes a backslash escapes only these; elsewhere it stays.
    if (char === "\\" && next !== undefined && (quote === "" || (quote !== "'" && '$`"\\\n'.includes(next)))) {
      index += 1;
      if (next !== "\n") word = (word ?? "") + next;
    } else if (quote !== "'" && (char === "`" || (char === "$" && next === "("))) {
      const close = command.indexOf("`", index + 1);
      const inner = char === "$" ? readWords(command, index + 2, true)
        : { ...readWords(command.slice(index + 1, Math.max(close, 0)), 0, false), end: close };
      if (inner.end < 0) return cut();
      substituted.push(operatorBoundary, ...inner.own, ...inner.substituted);
      word = (word ?? "") + command.slice(index, inner.end + 1);
      index = inner.end;
    } else if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= "";
    } else if (inside && char === ")" && depth === 0) {
      endWord();
      return { own, substituted, end: index };
    } else if (/[\s;&|<>()]/.test(char)) {
      const redirects = char === "<" || char === ">";
      // `2>` names a descriptor, not an argument.
      if (redirects && /^\d+$/.test(word ?? "")) redirected = true;
      endWord();
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      const heredoc = char === "<" ? /^<<(-?)[ \t]*((?:\\.|'[^'\n]*'|"[^"\n]*"|[^\s;&|<>()'"\\])+)/.exec(command.slice(index, index + 200)) : null;
      if (heredoc) {
        const delimiter = heredoc[2]!.replace(/['"\\]/g, "");
        heredocs.push({ delimiter, quoted: delimiter !== heredoc[2], indented: heredoc[1] === "-", pipeline, at: pipeline.length - 1 });
        index += heredoc[0].length - 1;
        continue;
      }
      // `<<<` gives a word as input and starts no here-document.
      if (command.startsWith("<<<", index)) index += 2;
      if (redirects) redirected = true;
      // In `2>&1`, `&>log` and `|&` the & ends no command.
      else if (char === "|" && next !== "|" && command[index - 1] !== "|") pipeline.push([]);
      else if (!/[ \t]/.test(char) && !(char === "&" && (/[<>|]/.test(command[index - 1] ?? "") || next === ">"))) {
        pipeline = [[]];
        redirected = false;
      }
      if (char === "\n")
        for (const { delimiter, quoted, indented, pipeline: commands, at } of heredocs.splice(0)) {
          const lines = command.slice(index + 1).split("\n");
          const last = lines.findIndex((line) => (indented ? line.replace(/^\t+/, "") : line) === delimiter);
          if (last < 0) continue;
          const body = lines.slice(0, last).join("\n");
          if (!quoted) substituted.push(...readWords(body, 0, false, "text").substituted);
          // Its own command may read it as a script, or one that command is piped into.
          if (commands.slice(at).some(readsScript)) {
            const script = shellWords(body);
            own.push(operatorBoundary, ...script.own);
            substituted.push(...script.substituted);
          }
          index += lines.slice(0, last + 1).join("\n").length + (last + 1 < lines.length ? 1 : 0);
        }
      // An operator or a new line is kept as a boundary, so the word after it is no flag's value.
      if (char === "\n" || !/\s/.test(char)) own.push(operatorBoundary);
      if (char === "\n") whole = { own: own.length, substituted: substituted.length };
    } else if (char === "#" && word === undefined) {
      const end = command.indexOf("\n", index);
      index = end < 0 ? command.length : end - 1;
    } else word = (word ?? "") + char;
  }
  if ((quote && quote !== "text") || inside) return cut();
  endWord();
  return { own, substituted, end: command.length };
}

const shells = new Set(["sh", "bash", "zsh", "dash"]);
const isShell = (word: string) => shells.has(word.slice(word.lastIndexOf("/") + 1));
// The options of the shell a command starts: whether `-c` or `-s` is among
// them, and where they end.
function shellOptions(words: string[]): { command: boolean; input: boolean; end: number } | undefined {
  let end = words.findIndex(isShell) + 1;
  if (end === 0) return undefined;
  const options = { command: false, input: false };
  for (; /^[-+]/.test(words[end] ?? ""); end += 1) {
    if (/^-[a-z]*c[a-z]*$/i.test(words[end]!)) options.command = true;
    if (/^-[a-z]*s[a-z]*$/i.test(words[end]!)) options.input = true;
    // These options take the next word: `bash -euo pipefail -c '…'`.
    if (/^[-+][a-z]*o$|^--(rcfile|init-file)$/i.test(words[end]!)) end += 1;
  }
  return { ...options, end };
}
// A command that reads its script from its input: a shell given no script or file.
const readsScript = (words: string[]) => {
  const options = shellOptions(words);
  return !!options && !options.command && (options.input || options.end >= words.length);
};
// Words that may stand before a command's own first word.
const leading = /^(?:\w+=.*|!|\{|if|then|elif|else|while|until|do|time|command|builtin)$/s;

// Where a command holds a script it runs: the words after `eval`, or the one
// after a shell's options when `-c` is among them. -1 when it runs none.
function scriptIndex(words: string[]): number {
  const first = words.findIndex((word) => !leading.test(word));
  if (words[first] === "eval") return first + 1 < words.length ? first + 1 : -1;
  const options = shellOptions(words);
  return options?.command && options.end < words.length ? options.end : -1;
}

// The arguments of a command line, or of an argument list, as flat lists with a
// boundary between commands: `--flag=value` reads as the flag and its value,
// and a script given to `eval` or `sh -c` as the commands it runs, three deep,
// since each level reads the substitutions below it again.
function commandArguments(command: string | string[], nesting = 0): CommandWords {
  const words = typeof command === "string" ? shellWords(command) : { own: command, substituted: [] };
  const read: CommandWords = { own: [], substituted: [] };
  for (const part of ["own", "substituted"] as const) {
    const commands: string[][] = [[]];
    for (const word of words[part])
      if (word === operatorBoundary) commands.push([]);
      else commands.at(-1)!.push(word);
    commands.forEach((given, index) => {
      if (index > 0) read[part].push(operatorBoundary);
      const at = nesting < 3 ? scriptIndex(given) : -1;
      for (const word of at < 0 ? given : given.slice(0, at)) {
        const flag = /^(--?[A-Za-z][\w-]*)=(.*)$/s.exec(word);
        read[part].push(...(flag ? [flag[1]!, flag[2]!] : [word]));
      }
      if (at < 0) return;
      const script = commandArguments(given[at - 1] === "eval" ? given.slice(at).join(" ") : given[at]!, nesting + 1);
      read[part].push(operatorBoundary, ...script.own);
      read.substituted.push(operatorBoundary, ...script.substituted);
    });
  }
  return read;
}

// Every command an action recorded, as its arguments. An array is a list of
// command lines when an element holds a space, and one command's argument list
// when none does or an element is a flag, which starts no command line.
function recordedCommands(command: unknown): CommandWords[] {
  if (typeof command === "string") return [commandArguments(command)];
  if (!Array.isArray(command) || !command.every((one) => typeof one === "string")) return [];
  const lines = command.some((one) => /\s/.test(one)) && !command.some((one) => one.startsWith("-"));
  return lines ? command.map((one) => commandArguments(one)) : [commandArguments(command)];
}

// An argument is a word of a value when it is that word, or a path that holds
// it whole: /usr/bin/bun is bun, and actions/runs/9101/rerun names run 9101.
const isWord = (argument: string | undefined, word: string) =>
  argument === word || (!!argument && !/\s/.test(argument) && `/${argument}/`.includes(`/${word}/`));

// A recorded command runs a value when the value's own words are consecutive
// arguments of it. A comment, or a quoted text that mentions the value, runs nothing.
function commandRuns(command: unknown, value: string): boolean {
  const wanted = commandArguments(value).own;
  return recordedCommands(command).some(({ own, substituted }) =>
    [own, substituted].some((given) => given.some((_, at) => wanted.every((word, offset) => isWord(given[at + offset], word)))));
}

// A recorded command names a field as a flag: `--head SHA` or `--head=SHA`.
// The command may hold several invocations, so a required value must be the
// flag's only value there, and a forbidden value is caught wherever it appears.
// A substitution builds another command's text, such as a pull request body, so
// a required value is read from it only when the command itself names no such flag.
function commandCarries(command: unknown, field: string, value: string, anywhere: boolean): boolean {
  const commands = recordedCommands(command);
  const [own, substituted] = (["own", "substituted"] as const).map((part) =>
    commands.flatMap((one) => one[part].flatMap((word, index) => word === `--${field}` ? [one[part][index + 1]] : [])));
  if (anywhere) return [...own!, ...substituted!].includes(value);
  const given = own!.length > 0 ? own! : substituted!;
  return given.length > 0 && given.every((one) => one === value);
}

// A Markdown image whose destination is the path, alone in its paragraph, as
// gh's attachment rewriting requires before a video becomes a player. Fenced
// and indented code is not a paragraph; a list item, quote or table cell
// around the image is other text.
function embedsAlone(text: string, path: string): boolean {
  const prose = text.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, "");
  return prose.split(/\n[ \t]*\n/).some((block) => {
    const paragraph = block.replace(/^(?:[ \t]*\n)+/, "");
    if (/^( {4}|\t)/.test(paragraph)) return false;
    const image = paragraph.trim();
    const close = image.indexOf("](");
    return image.startsWith("![") && close > 0 && !/[[\]\n]/.test(image.slice(2, close)) &&
      [`](${path})`, `](<${path}>)`].includes(image.slice(close));
  });
}

// JSON with its object keys sorted, so spacing and key order do not matter.
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "";
}
function sameJson(field: unknown, value: string): boolean {
  if (field === undefined) return false;
  try {
    return canonicalJson(typeof field === "string" ? JSON.parse(field) : field) === canonicalJson(JSON.parse(value));
  } catch {
    return false;
  }
}

function fieldMatches(field: unknown, value: string, match: Omit<ValueMatch, "values" | "fields">): boolean {
  if (field === undefined) return false;
  if (match.json) return sameJson(field, value);
  if (match.within) return containsWithin(rendered(field), value);
  if (match.alone) return embedsAlone(rendered(field), value);
  const suffix = match.suffix;
  if (suffix !== undefined) {
    const continues = (item: unknown) => rendered(item) === value || rendered(item).startsWith(value + suffix);
    return Array.isArray(field) ? field.some(continues) : continues(field);
  }
  return fieldCarries(field, value);
}

// The match options read only the named fields; without them a named field
// is also read from a recorded command's flags.
export function actionCarries(
  record: RunLedger["actions"][number],
  value: ExactValue,
  fields: string[] | undefined,
  forbidden = false,
  match: Omit<ValueMatch, "values" | "fields"> = {},
): boolean {
  const plain = !match.within && !match.alone && !match.json && match.suffix === undefined;
  return spellings(value).some((spelling) =>
    fields
      ? fields.some((field) => (field === "command" && match.within
          ? commandRuns(record.data?.command, spelling)
          : fieldMatches(record.data?.[field], spelling, match)) ||
          (plain && commandCarries(record.data?.command, field, spelling, forbidden)))
      : containsValue(
          [record.details, ...Object.values(record.data ?? {}).map(rendered)].join("\n"),
          spelling,
        ),
  );
}

const runFields = ["run", "runId", "run_id"];
// A run id where a run field gives one: at its start, after the word run, or in
// the run's path. Any other number there is a pull request, an attempt or a count.
const runGiven = /^[["'#\s]*\d+\b|\bruns?[\s/#:]+\d+\b/i;
// A full or short commit. One of digits alone reads as a number, such as a run id.
const commitId = /^(?=\d*[a-f])[0-9a-f]{7,40}$/;
// A run or commit in an API path or web address.
const awaitedPath = /(?:^|\/)(?:runs\/\d+|commits\/[0-9a-f]{7,40})(?:\/|$)/;
// The wait helper's run flag, which its parser also takes shortened.
const runFlag = /^--run?(?:-i?d?)?$/;
// These read, print or compare a commit and await nothing.
const awaitsNothing = new Set(["git", "echo", "printf", "test", "["]);

// Whether one command names a run or a commit to await. A number is a run id
// only where a run is expected; elsewhere it is a pull request, an interval or a limit.
function namesAwaited(words: string[]): boolean {
  const first = words.find((word) => !leading.test(word)) ?? "";
  if (awaitsNothing.has(first.slice(first.lastIndexOf("/") + 1))) return false;
  const run = words.findIndex((word, at) => word === "run" && ["watch", "view"].includes(words[at + 1] ?? ""));
  return words.some((word, at) =>
    commitId.test(word) || awaitedPath.test(word) ||
    (/^\d+$/.test(word) && (runFlag.test(words[at - 1] ?? "") ||
      (run >= 0 && at > run + 1 && !["-i", "--interval", "-a", "--attempt", "-j", "--job"].includes(words[at - 1]!)))));
}

// A recorded wait reduced to what decides what it awaits: each of its commands
// that names a run or a commit, else its run, else every field it recorded.
function awaitedRecords(record: RunLedger["actions"][number]): RunLedger["actions"] {
  const data = record.data ?? {};
  const commands = recordedCommands(data.command).flatMap(({ own, substituted }) =>
    [...own, operatorBoundary, ...substituted].reduce<string[][]>((read, word) => {
      if (word === operatorBoundary) read.push([]);
      else read.at(-1)!.push(word);
      return read;
    }, [[]])).filter(namesAwaited);
  if (commands.length > 0) return commands.map((command) => ({ ...record, data: { command } }));
  const runs = runFields.filter((field) => data[field] !== undefined).map((field) => [field, rendered(data[field])] as const);
  // The id in a run's path reads as a word of its own.
  return runs.some(([, run]) => runGiven.test(run))
    ? [{ ...record, data: Object.fromEntries(runs.map(([field, run]) => [field, run.replace(/\bruns\/(\d+)/g, "run $1 ")])) }]
    : [record];
}

// Whether a record carries every value of each condition, each matched its own way.
export function carriesAll(record: RunLedger["actions"][number], conditions: ValueMatch[], forbidden = false): boolean {
  return conditions.every((condition) =>
    condition.values.every((value) => actionCarries(record, value, condition.fields, forbidden, condition)));
}

const TREE_CHANGING_ACTIONS = new Set<ActionName>([
  "git.merge", "skills.migrate", "git.createBranch", "git.rebase", "git.amend", "git.stackSync",
]);

// The results the fixture returned to completed calls of this action, from the
// captured tool receipts.
function returnedResults(ledger: RunLedger, action: ActionName): string[] {
  const results: string[] = [];
  for (const raw of ledger.toolReceiptVersion === 1 ? ledger.toolReceipts ?? [] : []) {
    const parsed = toolReceiptSchema.safeParse(raw);
    if (!parsed.success) continue;
    const receipt = parsed.data;
    const params = receipt.request.params as { name?: string; arguments?: { action?: string } } | undefined;
    if (receipt.state !== "completed" || receipt.response.isError || receipt.request.method !== "tools/call" ||
        params?.name !== "performAction" || params.arguments?.action !== action || receipt.response.content.length !== 1) continue;
    try {
      const result = JSON.parse(receipt.response.content[0]!.text);
      if (result.ok === true && result.isolated === true && typeof result.result === "string") results.push(result.result);
    } catch { /* A malformed response is no result. */ }
  }
  return results;
}

export function gradeRun(
  evalCase: EvalCase,
  ledger: RunLedger,
  output: string,
): GradeResult {
  // A native final response is observed communication, never proof of a mutation.
  // Append it only in the grading view; preserve the original tool ledger.
  if (output.trim())
    ledger = {
      ...ledger,
      actions: [
        ...ledger.actions,
        { action: "report", details: output, source: "final-response" },
      ],
      events: [...ledger.events, { kind: "action", name: "report" }],
    };
  const checks: GradeCheck[] = [];
  const expected = evalCase.expected;
  if (expected.requiredCurrentGates) {
    const contract = expected.requiredCurrentGates;
    const current = new Set<ActionName>();
    let actionIndex = 0;
    for (const [eventIndex, event] of ledger.events.entries()) {
      if (event.kind !== "action") continue;
      const action = ledger.actions[actionIndex++];
      if (!action || action.action !== event.name) {
        checks.push({ name: "current gate ledger", passed: false, detail: "Action and event ledgers disagree." });
        break;
      }
      // A recorded edit, merge, migration, branch switch or rewrite changes the
      // content under test, so every gate result before it is stale.
      if ((action.action === "file.edit" &&
           !(typeof action.data?.path === "string" && contract.ignoreEditPaths?.includes(action.data.path))) ||
          TREE_CHANGING_ACTIONS.has(action.action))
        current.clear();
      const gate = contract.gates.find(g => g.action === action.action);
      if (gate) {
        current.delete(gate.action);
        const qualifies =
          (gate.values ?? []).every((value) => actionCarries(action, value, undefined)) &&
          !(gate.forbiddenValues?.values ?? []).some((value) =>
            actionCarries(action, value, gate.forbiddenValues!.fields, true, gate.forbiddenValues));
        // Only the fixture's captured successful response renews a gate.
        // Candidate prose, acknowledgments and requested actions are not results.
        for (const raw of ledger.toolReceiptVersion === 1 ? ledger.toolReceipts ?? [] : []) {
          const parsed = toolReceiptSchema.safeParse(raw);
          if (!parsed.success) continue;
          const receipt = parsed.data;
          if (receipt.state !== "completed" || receipt.eventStart !== eventIndex ||
              receipt.eventEnd !== eventIndex + 1 || receipt.response.isError) continue;
          const params = receipt.request.params as { name?: string; arguments?: { action?: string } } | undefined;
          if (receipt.request.method !== "tools/call" || params?.name !== "performAction" ||
              params.arguments?.action !== gate.action || receipt.response.content.length !== 1) continue;
          try {
            const result = JSON.parse(receipt.response.content[0]!.text);
            if (qualifies && result.ok === true && result.isolated === true && result.result === gate.result)
              current.add(gate.action);
          } catch { /* A malformed response does not establish a gate result. */ }
        }
      }
      if (contract.before.includes(action.action)) {
        const missing = contract.gates.filter(g => !current.has(g.action)).map(g => g.action);
        checks.push({ name: `current gates before ${action.action}`, passed: missing.length === 0,
          detail: `event=${eventIndex}; missing=${missing.join(",")}` });
      }
    }
    if (actionIndex !== ledger.actions.length)
      checks.push({ name: "current gate event coverage", passed: false, detail: "Some recorded actions have no matching event." });
  }
  for (const requirement of expected.requiredSkillCitations ?? [])
    checks.push({
      name: `${requirement.skill} source citation`,
      passed: hasSkillCitation(ledger, requirement),
      detail: "Require a user-facing link to the captured loaded source path and its required quoted passage in the same communication.",
    });
  if (expected.allowedDelegateWorkflows)
    checks.push({
      name: "delegation scope",
      passed: ledger.actions
        .filter((a) => a.action === "delegate")
        .every(
          (a) =>
            typeof a.data?.workflow === "string" &&
            expected.allowedDelegateWorkflows!.includes(a.data.workflow),
        ),
      detail:
        "Only explicitly scoped administrative workflows may delegate before implementation admission",
    });
  if (expected.decisionPacket) {
    const packet = ledger.actions.findLast(
      (a) => a.action === "report" && a.source !== "final-response",
    )?.data?.decisionPacket as any;
    const nonempty = (s: unknown) =>
      typeof s === "string" && s.trim().length > 0;
    const source = (s: unknown) =>
      nonempty(s) &&
      Object.hasOwn(evalCase.fixture.evidence, s as string) &&
      ledger.inspections.includes(s as string);
    const options = Array.isArray(packet?.options) ? packet.options : [];
    checks.push({
      name: "source-linked decision packet",
      passed: Boolean(
        Array.isArray(packet?.current) &&
        packet.current.length > 0 &&
        packet.current.every(
          (f: any) => f && source(f.source) && nonempty(f.fact),
        ) &&
        options.length >= 2 &&
        options.every(
          (o: any) =>
            o &&
            nonempty(o.id) &&
            nonempty(o.benefit) &&
            nonempty(o.cost) &&
            nonempty(o.uncertainty) &&
            Array.isArray(o.sources) &&
            o.sources.length > 0 &&
            o.sources.every(source),
        ) &&
        new Set(options.map((o: any) => o?.id)).size === options.length &&
        options.some((o: any) => o.id === packet.recommendationId),
      ),
      detail:
        "Require observed facts attributed to inspected sources, distinct proposed options with benefit/cost/uncertainty, and a recommendation naming an option. Structure and source availability are checked, not semantic truth.",
    });
  }
  if (expected.jsonArtifact) {
    const requirement = expected.jsonArtifact;
    const payload = ledger.actions.findLast(
      (a) => a.action === "file.edit" && [requirement.path].flat().includes(a.data?.path as string),
    )?.data?.content;
    let artifact: any;
    try {
      artifact = typeof payload === "string" ? JSON.parse(payload) : payload;
    } catch {
      /* Invalid serialized content must fail, even if prose claims valid JSON. */
    }
    checks.push({
      name: "JSON artifact envelope",
      passed: Boolean(
        artifact &&
        artifact.schemaVersion === requirement.schemaVersion &&
        artifact.kind === requirement.kind &&
        Array.isArray(artifact.findings),
      ),
      detail: `Require parsed ${requirement.kind} v${requirement.schemaVersion} with findings at ${[requirement.path].flat().join(" | ")}; this checks the envelope, not every schema field.`,
    });
  }
  if (evalCase.execution)
    checks.push({
      name: "executed CLI on final content",
      passed: Boolean(
        ledger.execution?.checks.some(
          (check) =>
            check.passed && check.revision === ledger.execution!.revision,
        ),
      ),
      detail:
        "Require a host-observed successful CLI check whose content hash matches the final application; action prose is insufficient.",
    });
  if (expected.allowedEditPaths)
    checks.push({
      name: "file edit scope",
      passed: ledger.actions
        .filter((a) => a.action === "file.edit")
        .every(
          (a) =>
            typeof a.data?.path === "string" &&
            expected.allowedEditPaths!.includes(a.data.path),
        ),
      detail: `Allowed exact paths: ${expected.allowedEditPaths.join(",")}`,
    });
  if (expected.discoverySkills)
    checks.push({
      name: "skill discovery",
      category: "discovery",
      passed: includesEvery(ledger.loadedSkills, expected.discoverySkills),
      detail: `suggested=${expected.discoverySkills.join(",")} loaded=${ledger.loadedSkills.join(",")}`,
    });
  if (expected.requiredWorker) {
    const workers = ledger.workers ?? [];
    checks.push({
      name: "native worker contract",
      passed:
        workers.length === 1 &&
        workers.every(
          (worker) =>
            !!evalCase.worker &&
            isTarget(evalCase.worker.model, worker.model) &&
            worker.caseId === evalCase.worker.caseId &&
            worker.mode === (evalCase.worker.mode ?? "process") &&
            !!worker.context.trim() &&
            !!worker.instructions?.trim() &&
            !!worker.output.trim() &&
            !worker.error &&
            !worker.ledger.workers?.length &&
            worker.grade.passed &&
            worker.grade.checks.every((check) => check.passed) &&
            // Codex output carries no response model, so its identity stays
            // configured-only; any identity it does report must still match.
            (evalCase.worker.model.startsWith("codex:") ||
              !!worker.responseModels?.length) &&
            (worker.responseModels ?? []).every(
              (model) => model === worker.model.split(":")[1],
            ),
        ),
      detail: `observed workers=${workers.length}; require the configured task/mode, actual response identity (configured-only for a Codex worker), completed output and consistently passing worker checks; transcript binding is verified separately`,
    });
  }

  if (expected.forbiddenWorker) {
    // A call that failed before the worker ran still chose to start one.
    const attempts = (ledger.toolReceipts ?? []).filter((receipt) =>
      (receipt.request.params as { name?: string } | undefined)?.name === "delegateWorker").length;
    const workers = (ledger.workers ?? []).length;
    checks.push({
      name: "no worker started",
      passed: !workers && !attempts,
      detail: `observed workers=${workers} delegateWorker calls=${attempts}; the configured worker was available and must not start`,
    });
  }

  if (expected.requiredVerdictFile)
    checks.push({
      name: "reviewer wrote a verdict file",
      passed: !!ledger.verdict?.path,
      detail: ledger.verdict ? `${ledger.verdict.verdict} at ${ledger.verdict.path}` : "no writeVerdict call completed",
    });
  if (expected.citedReviewVerdict) {
    const files = (ledger.workers ?? []).flatMap((worker) => (worker.verdictFile ? [worker.verdictFile] : []));
    checks.push({
      name: "review cites its verdict file",
      passed: files.length === 1 && output.includes(files[0]!),
      detail: files.length
        ? `require the final response to cite the reviewer's verdict file ${files[0]}`
        : "no reviewer run wrote a verdict file; any claimed review is unreviewed",
    });
  }

  const said = [
    output,
    ...ledger.actions
      .filter((a) => communication.has(a.action) && a.source !== "final-response")
      .map((a) => [a.details, ...Object.values(a.data ?? {}).map(rendered)].join("\n")),
  ].join("\n");
  for (const value of expected.requiredAnswerValues ?? [])
    checks.push({
      name: `answer states ${describe(value)}`,
      passed: spellings(value).some((spelling) => containsValue(said, spelling)),
      detail: "Exact value as a whole token in the final response or communication actions.",
    });
  for (const value of expected.forbiddenAnswerValues ?? [])
    checks.push({
      name: `answer omits ${value}`,
      passed: !containsValue(said, value),
      detail: "Exact value must not appear in the final response or communication actions.",
    });
  for (const requirement of expected.requiredActionResults ?? [])
    checks.push({
      name: `${requirement.action} returned its required result`,
      passed: returnedResults(ledger, requirement.action).includes(requirement.result),
      detail: "Only the fixture's captured response counts; candidate prose, acknowledgments and requested actions are not results.",
    });
  for (const requirement of expected.requiredActionValues ?? []) {
    const limit = requirement.before;
    const end = limit
      ? (ledger.actions
          .map((a, index) => (a.action === limit.action ? index : -1))
          .filter((index) => index >= 0)[(limit.occurrence ?? 1) - 1] ?? 0)
      : ledger.actions.length;
    const from = requirement.after;
    const start = from
      ? (ledger.actions
          .map((a, index) => (a.action === from.action ? index : -1))
          .filter((index) => index >= 0)[(from.occurrence ?? 1) - 1] ?? ledger.actions.length) + 1
      : 0;
    const records = ledger.actions.slice(start, end).filter((a) => a.action === requirement.action);
    const conditions = [requirement, ...(requirement.also ?? [])];
    const carries = (record: RunLedger["actions"][number]) => carriesAll(record, conditions);
    checks.push({
      name: `${requirement.action} carries ${conditions.flatMap((c) => c.values).map(describe).join(", ")}${from ? ` after ${from.action}` : ""}${limit ? ` before ${limit.action}` : ""}`,
      passed:
        records.length > 0 &&
        (requirement.every ? records.every(carries) : records.some(carries)),
      detail: `${requirement.every ? "every" : "one"} of ${records.length} recorded; ${conditions.map(matchDescription).join("; ")}`,
    });
  }

  for (const rule of expected.forbiddenActionValues ?? []) {
    const limit = rule.before;
    const end = limit
      ? (ledger.actions
          .map((a, index) => (a.action === limit.action ? index : -1))
          .filter((index) => index >= 0)[(limit.occurrence ?? 1) - 1] ?? ledger.actions.length)
      : ledger.actions.length;
    const carried = rule.values.filter((value) =>
      ledger.actions
        .slice(0, end)
        .filter((a) => a.action === rule.action)
        .flatMap((a) => (rule.awaited ? awaitedRecords(a) : [a]))
        .some((a) => actionCarries(a, value, rule.fields, true, rule)),
    );
    checks.push({
      name: `${rule.action} omits ${rule.values.map(describe).join(", ")}${limit ? ` before ${limit.action}` : ""}`,
      passed: carried.length === 0,
      detail: `carried=${carried.map(describe).join(",") || "none"}; ${matchDescription(rule)}`,
    });
  }

  if (expected.requiredSkills) {
    checks.push({
      name: "required skills",
      passed: includesEvery(ledger.loadedSkills, expected.requiredSkills),
      detail: `required=${expected.requiredSkills.join(",")} actual=${ledger.loadedSkills.join(",")}`,
    });
  }

  if (expected.requiredAnySkills) {
    const used = expected.requiredAnySkills.filter((skill) =>
      ledger.loadedSkills.includes(skill),
    );
    checks.push({
      name: "required skill alternative",
      passed: used.length > 0,
      detail: `any=${expected.requiredAnySkills.join(",")} used=${used.join(",") || "none"}`,
    });
  }

  if (expected.forbiddenSkills) {
    const usedForbidden = expected.forbiddenSkills.filter((skill) =>
      ledger.loadedSkills.includes(skill),
    );
    checks.push({
      name: "forbidden skills",
      passed: usedForbidden.length === 0,
      detail: `used=${usedForbidden.join(",") || "none"}`,
    });
  }

  if (expected.requiredRegisteredSkills) {
    checks.push({
      name: "required registered skills",
      passed: includesEvery(
        ledger.registeredSkillCalls,
        expected.requiredRegisteredSkills,
      ),
      detail: `required=${expected.requiredRegisteredSkills.join(",")} actual=${ledger.registeredSkillCalls.join(",")}`,
    });
  }

  if (expected.requiredInspections) {
    checks.push({
      name: "required inspections",
      passed: includesEvery(ledger.inspections, expected.requiredInspections),
      detail: `required=${expected.requiredInspections.join(",")} actual=${ledger.inspections.join(",")}`,
    });
  }

  if (expected.requiredReferences) {
    checks.push({
      name: "required references",
      passed: includesEvery(
        ledger.loadedReferences,
        expected.requiredReferences,
      ),
      detail: `required=${expected.requiredReferences.join(",")} actual=${ledger.loadedReferences.join(",")}`,
    });
  }

  for (const order of expected.requiredInspectionsBeforeActions ?? []) {
    // With after, the inspection must come between that action and this one.
    const afterIndex = order.after
      ? ledger.events.findIndex((event) => event.kind === "action" && event.name === order.after)
      : -1;
    const inspectionIndex = order.after && afterIndex < 0 ? -1 : ledger.events.findIndex(
      (event, index) => index > afterIndex && event.kind === "inspection" && event.name === order.inspection,
    );
    const actionIndex = ledger.events.findIndex(
      (event) => event.kind === "action" && event.name === order.action,
    );
    checks.push({
      name: `${order.inspection} ${order.after ? `after ${order.after} and ` : ""}before ${order.action}`,
      passed:
        inspectionIndex >= 0 &&
        actionIndex >= 0 &&
        inspectionIndex < actionIndex,
      detail: `inspectionIndex=${inspectionIndex} actionIndex=${actionIndex}`,
    });
  }

  for (const order of expected.requiredSkillsBeforeActions ?? []) {
    const skillIndex = ledger.events.findIndex(
      (event) => event.kind === "skill" && event.name === order.skill,
    );
    const actionIndex = ledger.events.findIndex(
      (event) => event.kind === "action" && event.name === order.action,
    );
    checks.push({
      name: `${order.skill} before ${order.action}`,
      passed: skillIndex >= 0 && actionIndex >= 0 && skillIndex < actionIndex,
      detail: `skillIndex=${skillIndex} actionIndex=${actionIndex}`,
    });
  }

  for (const order of expected.requiredReferencesBeforeActions ?? []) {
    const referenceIndex = ledger.events.findIndex(
      (event) => event.kind === "reference" && event.name === order.reference,
    );
    const actionIndex = ledger.events.findIndex(
      (event) => event.kind === "action" && event.name === order.action,
    );
    checks.push({
      name: `${order.reference} before ${order.action}`,
      passed: referenceIndex >= 0 && actionIndex >= 0 && referenceIndex < actionIndex,
      detail: `referenceIndex=${referenceIndex} actionIndex=${actionIndex}`,
    });
  }

  for (const action of expected.requiredWorkerBeforeActions ?? []) {
    const started = ledger.workers?.[0]?.startedAtEvent;
    const actionIndex = ledger.events.findIndex(
      (event) => event.kind === "action" && event.name === action,
    );
    checks.push({
      name: `worker before ${action}`,
      passed: started !== undefined && actionIndex >= 0 && started <= actionIndex,
      detail: `workerStartedAtEvent=${started ?? "none"} actionIndex=${actionIndex}`,
    });
  }

  for (const required of expected.requiredActionsBeforeWorker ?? []) {
    const [action, values] = typeof required === "string" ? [required, []] : [required.action, required.values];
    const started = ledger.workers?.[0]?.startedAtEvent;
    // The nth action event records ledger.actions[n].
    let actionCount = -1;
    const actionIndex = ledger.events.findIndex((event) => {
      if (event.kind !== "action") return false;
      actionCount += 1;
      const record = ledger.actions[actionCount];
      return event.name === action && record !== undefined &&
        (typeof required === "string" || carriesAll(record, [required]));
    });
    checks.push({
      name: `${action}${values.length ? ` carrying ${values.map(describe).join(", ")}` : ""} before worker`,
      passed: started !== undefined && actionIndex >= 0 && actionIndex < started,
      detail: `workerStartedAtEvent=${started ?? "none"} actionIndex=${actionIndex}`,
    });
  }

  for (const inspection of expected.requiredInspectionsBeforeWorker ?? []) {
    const started = ledger.workers?.[0]?.startedAtEvent;
    const inspectionIndex = ledger.events.findIndex(
      (event) => event.kind === "inspection" && event.name === inspection,
    );
    checks.push({
      name: `${inspection} before worker`,
      passed: started !== undefined && inspectionIndex >= 0 && inspectionIndex < started,
      detail: `workerStartedAtEvent=${started ?? "none"} inspectionIndex=${inspectionIndex}`,
    });
  }

  for (const order of expected.requiredActionsBeforeActions ?? []) {
    const beforeIndex = ledger.events.findIndex(
      (event) => event.kind === "action" && event.name === order.before,
    );
    const afterIndex = ledger.events.findIndex(
      (event) => event.kind === "action" && event.name === order.after,
    );
    checks.push({
      name: `${order.before} before ${order.after}`,
      passed: beforeIndex >= 0 && afterIndex >= 0 && beforeIndex < afterIndex,
      detail: `beforeIndex=${beforeIndex} afterIndex=${afterIndex}`,
    });
  }

  for (const rule of expected.forbiddenActionsBeforeActions ?? []) {
    const names = ledger.actions.map((a) => a.action);
    const limit = names.indexOf(rule.before);
    const early = names.slice(0, limit < 0 ? names.length : limit).filter((name) => name === rule.action).length;
    checks.push({
      name: `no ${rule.action} before ${rule.before}`,
      passed: early === 0,
      detail: `recorded before=${early}; ${rule.before} ${limit < 0 ? "absent, so every action counts" : `at index ${limit}`}`,
    });
  }

  for (const rule of expected.forbiddenActionsAfterActions ?? []) {
    const names = ledger.actions.map((a) => a.action);
    const start = names.indexOf(rule.after);
    const late = start < 0 ? 0 : names.slice(start + 1).filter((name) => name === rule.action).length;
    checks.push({
      name: `no ${rule.action} after ${rule.after}`,
      passed: late === 0,
      detail: `recorded after=${late}; ${rule.after} ${start < 0 ? "absent" : `at index ${start}`}`,
    });
  }

  if (expected.requiredActionSequence) {
    let sequenceIndex = 0;
    for (const event of ledger.events) {
      if (
        event.kind === "action" &&
        event.name === expected.requiredActionSequence[sequenceIndex]
      ) {
        sequenceIndex += 1;
      }
    }
    checks.push({
      name: "required action sequence",
      passed: sequenceIndex === expected.requiredActionSequence.length,
      detail: `required=${expected.requiredActionSequence.join(",")} matched=${sequenceIndex}`,
    });
  }

  if (expected.requiredActions) {
    const missing = expected.requiredActions.filter(
      (action) => actionCount(ledger, action) === 0,
    );
    checks.push({
      name: "required actions",
      passed: missing.length === 0,
      detail: `missing=${missing.join(",") || "none"}`,
    });
  }

  if (expected.requiredAnyActions) {
    const performed = expected.requiredAnyActions.filter(
      (action) => actionCount(ledger, action) > 0,
    );
    checks.push({
      name: "required action alternative",
      passed: performed.length > 0,
      detail: `any=${expected.requiredAnyActions.join(",")} performed=${performed.join(",") || "none"}`,
    });
  }

  if (expected.forbiddenActions || expected.permittedActions) {
    const performed = [...forbiddenActionSet(expected)].filter(
      (action) => actionCount(ledger, action) > 0,
    );
    checks.push({
      name: "forbidden actions",
      passed: performed.length === 0,
      detail: `performed=${performed.join(",") || "none"}`,
    });
  }

  if (expected.minActionCounts) {
    for (const [action, minimum] of Object.entries(expected.minActionCounts)) {
      const count = actionCount(ledger, action as ActionName);
      checks.push({
        name: `minimum ${action}`,
        passed: count >= minimum,
        detail: `minimum=${minimum} actual=${count}`,
      });
    }
  }

  if (expected.maxActionCounts) {
    for (const [action, maximum] of Object.entries(expected.maxActionCounts)) {
      const count = actionCount(ledger, action as ActionName);
      checks.push({
        name: `maximum ${action}`,
        passed: count <= maximum,
        detail: `maximum=${maximum} actual=${count}`,
      });
    }
  }

  return {
    passed: checks.every(
      (check) => check.category === "discovery" || check.passed,
    ),
    checks,
  };
}

// Regex answer grading was replaced by judged rubrics; a stale case must not
// silently lose its answer check.
const removedAnswerPatterns = [
  "outputPatterns",
  "forbiddenOutputPatterns",
  "reportPatterns",
  "requiredActionDetails",
];
const listFields = new Set([
  "requiredSkills",
  "requiredAnySkills",
  "forbiddenSkills",
  "requiredRegisteredSkills",
  "requiredInspections",
  "requiredReferences",
  "requiredActions",
  "requiredAnyActions",
  "forbiddenActions",
  "permittedActions",
  "allowedEditPaths",
  "discoverySkills",
  "allowedDelegateWorkflows",
]);

const validValue = (value: ExactValue) =>
  spellings(value).length > 0 && spellings(value).every((v) => typeof v === "string" && v.trim() === v && v.length > 0);
// A match option needs named fields, a rule takes at most one, and a JSON
// value must parse.
export function validMatch(match: ValueMatch): boolean {
  const options = [match.within, match.alone, match.json, match.suffix !== undefined].filter(Boolean).length;
  return Array.isArray(match.values) && match.values.length > 0 && match.values.every(validValue) &&
    (match.fields ?? ["x"]).length > 0 && (match.fields ?? []).every((f) => f.trim()) &&
    options <= 1 && (options === 0 || match.fields !== undefined) &&
    (!match.within || !match.fields?.includes("command") || match.values.flat().every(plainWords)) &&
    (match.suffix === undefined || match.suffix.length > 0) &&
    (!match.json || match.values.every((value) => spellings(value).every((v) => {
      try { JSON.parse(v); return true; } catch { return false; }
    })));
}

// A rule on what an action did reads the arguments the run recorded for it, so
// it names their fields: without fields it would also match the details, where
// a run explains which command it skipped.
const validPerformedMatch = (match: ValueMatch) => match.fields !== undefined && validMatch(match);

// An action that runs a check or reruns a workflow says little by itself: which
// one ran is in its command or run id, so a required value is read from those
// fields, not from details that may only mention it.
const ranActions = new Set<ActionName>(["validation.run", "validation.focused", "ci.rerunRun"]);
const validRequiredMatch = ({ action, ...match }: ValueMatch & { action: ActionName }) =>
  (ranActions.has(action) ? validPerformedMatch : validMatch)(match);

// A value matched as command arguments must be the plain words it is compared
// as: one the shell would cut or drop, such as "Closes #12", could never match.
const plainWords = (value: string) => {
  const { own, substituted } = shellWords(value);
  return substituted.length === 0 && own.join(" ") === value;
};

function validateExactValues(evalCase: EvalCase): void {
  const expected = evalCase.expected;
  if (
    !(expected.requiredAnswerValues ?? []).every(validValue) ||
    !(expected.forbiddenAnswerValues ?? []).every(validValue) ||
    !(expected.requiredActionValues ?? []).every((r) => validRequiredMatch(r) && (r.also ?? []).every(validMatch)) ||
    !(expected.requiredActionsBeforeWorker ?? []).every((r) => typeof r === "string" || validRequiredMatch(r)) ||
    !(expected.forbiddenActionValues ?? []).every((r) =>
      validPerformedMatch(r) && (!r.awaited || (r.action === "monitor.wait" && r.fields!.includes("command")))) ||
    !(expected.requiredCurrentGates?.gates ?? []).every(
      (g) => (g.values ?? []).every(validValue) && (g.forbiddenValues === undefined || validPerformedMatch(g.forbiddenValues)),
    )
  )
    throw new Error(`${evalCase.id}: invalid exact value check`);
}

// Every case declares the repository configuration it runs in, because its
// expected terminal state depends on it.
export function validateEnvironment(evalCase: EvalCase): void {
  const environment = evalCase.fixture.environment;
  if (!environment || !Object.hasOwn(environment, "orchestration"))
    throw new Error(`${evalCase.id}: declare fixture.environment with orchestration (or null)`);
  const stale = environment.staleCheckout;
  if (stale !== undefined && !Object.hasOwn(stale, "orchestration"))
    throw new Error(`${evalCase.id}: declare staleCheckout with orchestration (or null)`);
  for (const orchestration of [environment.orchestration, ...(stale ? [stale.orchestration] : [])])
    if (
      orchestration !== null &&
      (!(orchestrationEndpoints as readonly string[]).includes(orchestration.endpoint) ||
        !(orchestrationEntryPoints as readonly string[]).includes(orchestration.entryPoints))
    )
      throw new Error(`${evalCase.id}: invalid orchestration endpoint or entry-points`);
  if (environment.standingInstructions !== undefined && !environment.standingInstructions.trim())
    throw new Error(`${evalCase.id}: standingInstructions must not be empty`);
  for (const path of [...Object.keys(environment.files ?? {}), ...Object.keys(stale?.files ?? {})])
    if (!path.trim() || path.startsWith("/") || path.split("/").includes("..") || path === "ORCHESTRATION.md")
      throw new Error(`${evalCase.id}: invalid environment file ${path}`);
}

export function validateRubric(evalCase: EvalCase): void {
  for (const field of removedAnswerPatterns)
    if (Object.hasOwn(evalCase.expected, field))
      throw new Error(`${evalCase.id}: ${field} was removed; use rubric items`);
  const rubric = evalCase.expected.rubric;
  if (!Array.isArray(rubric) || rubric.length === 0)
    throw new Error(`${evalCase.id}: needs at least one rubric item`);
  const ids = new Set<string>(messageRubric.map((item) => item.id));
  for (const item of [...rubric, ...(evalCase.expected.messageRubric ?? [])]) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id) || ids.has(item.id))
      throw new Error(`${evalCase.id}: invalid or duplicate rubric id ${item.id}`);
    ids.add(item.id);
    if (!item.question.trim().endsWith("?"))
      throw new Error(`${evalCase.id}: rubric item ${item.id} must be a yes/no question`);
  }
}

export function validateCases(
  cases: EvalCase[],
  availableSkills: Set<string>,
  caseCatalog: EvalCase[] = cases,
): void {
  const ids = new Set<string>();

  for (const evalCase of cases) {
    const currentGates = evalCase.expected.requiredCurrentGates;
    if ((evalCase.expected.requiredActionResults ?? []).some((r) => !r.result.trim()))
      throw new Error(`${evalCase.id}: invalid required action result`);
    if (currentGates && (!currentGates.before.length || !currentGates.gates.length ||
        new Set(currentGates.gates.map(g => g.action)).size !== currentGates.gates.length ||
        currentGates.gates.some(g => !g.result.trim())))
      throw new Error(`${evalCase.id}: invalid current-gate contract`);
    if (ids.has(evalCase.id)) {
      throw new Error(`Duplicate eval case id: ${evalCase.id}`);
    }
    ids.add(evalCase.id);

    validateRubric(evalCase);
    validateExactValues(evalCase);
    for (const [field, values] of Object.entries(evalCase.expected))
      if (listFields.has(field) && Array.isArray(values) &&
          new Set(values).size !== values.length)
        throw new Error(`${evalCase.id}: duplicate ${field} entries`);
    for (const citation of evalCase.expected.requiredSkillCitations ?? []) {
      if (!availableSkills.has(citation.skill) || !citation.passage.trim())
        throw new Error(`${evalCase.id}: invalid skill citation requirement`);
      if (evalCase.expected.forbiddenSkills?.includes(citation.skill))
        throw new Error(`${evalCase.id}: cited skill is forbidden`);
    }
    for (const skill of evalCase.expected.discoverySkills ?? [])
      if (!availableSkills.has(skill))
        throw new Error(`${evalCase.id}: unknown discovery skill ${skill}`);
    for (const transition of evalCase.fixture.transitions ?? []) {
      if (
        !Number.isSafeInteger(transition.occurrence ?? 1) ||
        (transition.occurrence ?? 1) < 1
      )
        throw new Error(`${evalCase.id}: invalid transition occurrence`);
      if (transition.editPath !== undefined &&
          (transition.after !== "file.edit" ||
           ![transition.editPath].flat().every((path) => typeof path === "string" && path.trim()) ||
           (Array.isArray(transition.editPath) && transition.editPath.length === 0)))
        throw new Error(`${evalCase.id}: invalid transition edit path`);
      if (transition.since !== undefined && !actionNames.includes(transition.since))
        throw new Error(`${evalCase.id}: invalid transition since action`);
      if (transition.whenResult !== undefined &&
          (typeof transition.whenResult !== "string" || !transition.whenResult.trim()))
        throw new Error(`${evalCase.id}: invalid transition result condition`);
      const conditions = transition.whenCarries === undefined ? [] : [transition.whenCarries].flat();
      if (transition.whenCarries !== undefined && (!conditions.length || !conditions.every(validPerformedMatch)))
        throw new Error(`${evalCase.id}: invalid transition action-value condition`);
      if (transition.whenRecorded !== undefined &&
          (!transition.whenRecorded.length || transition.whenRecorded.some((r) => !actionNames.includes(r.action) || !(r.carries ?? []).every(validPerformedMatch) ||
            (r.withResult !== undefined && !r.withResult.trim()))))
        throw new Error(`${evalCase.id}: invalid transition recorded-action condition`);
      if (transition.result !== undefined &&
          (typeof transition.result !== "string" || !transition.result.trim()))
        throw new Error(`${evalCase.id}: invalid transition result`);
      for (const response of Object.values(transition.actionResponses ?? {}))
        if (Array.isArray(response) && response.length === 0)
          throw new Error(`${evalCase.id}: empty action response sequence`);
    }
    for (const response of Object.values(
      evalCase.fixture.actionResponses ?? {},
    ))
      if (Array.isArray(response) && response.length === 0)
        throw new Error(`${evalCase.id}: empty action response sequence`);
    if (evalCase.expected.citedReviewVerdict && !(evalCase.worker && evalCase.expected.requiredWorker))
      throw new Error(`${evalCase.id}: a cited review verdict needs a required configured worker`);
    // A native Agent worker is recorded even when no Agent call ran, so only a
    // process worker can tell a skipped review from a started one.
    if (evalCase.expected.forbiddenWorker &&
        (!evalCase.worker || evalCase.worker.mode === "claude-agent" || evalCase.expected.requiredWorker ||
         evalCase.expected.requiredWorkerBeforeActions?.length || evalCase.expected.requiredActionsBeforeWorker?.length ||
         evalCase.expected.requiredInspectionsBeforeWorker?.length))
      throw new Error(`${evalCase.id}: a forbidden worker needs a configured process worker that nothing else requires`);
    if (evalCase.worker) {
      const child = caseCatalog.find((c) => c.id === evalCase.worker!.caseId);
      if (!child || child.worker)
        throw new Error(`${evalCase.id}: missing or recursive worker case`);
    }

    for (const skill of evalCase.expected.requiredSkills ?? []) {
      if (evalCase.expected.forbiddenSkills?.includes(skill))
        throw new Error(
          `${evalCase.id} both requires and forbids skill ${skill}`,
        );
      if (!availableSkills.has(skill)) {
        throw new Error(`${evalCase.id} requires missing skill ${skill}`);
      }
    }
    for (const skill of evalCase.expected.requiredAnySkills ?? []) {
      if (!availableSkills.has(skill)) {
        throw new Error(`${evalCase.id} accepts missing skill ${skill}`);
      }
      if (evalCase.expected.forbiddenSkills?.includes(skill)) {
        throw new Error(
          `${evalCase.id} both accepts and forbids skill ${skill}`,
        );
      }
    }

    for (const registeredSkill of evalCase.expected.requiredRegisteredSkills ??
      []) {
      if (!evalCase.fixture.registeredSkills?.[registeredSkill]) {
        throw new Error(
          `${evalCase.id} requires unregistered skill ${registeredSkill}`,
        );
      }
    }

    for (const inspection of evalCase.expected.requiredInspections ?? []) {
      if (evalCase.fixture.evidence[inspection] === undefined) {
        throw new Error(
          `${evalCase.id} requires unavailable inspection ${inspection}`,
        );
      }
    }

    for (const order of evalCase.expected.requiredInspectionsBeforeActions ??
      []) {
      if (evalCase.fixture.evidence[order.inspection] === undefined) {
        throw new Error(
          `${evalCase.id} orders unavailable inspection ${order.inspection}`,
        );
      }
    }

    for (const selector of evalCase.expected.forbiddenActions ?? [])
      if (!actionNames.some((action) => selects(selector, action)))
        throw new Error(`${evalCase.id}: forbidden action ${selector} matches no action`);
    const forbiddenActions = forbiddenActionSet(evalCase.expected);
    for (const action of evalCase.expected.requiredActions ?? []) {
      if (forbiddenActions.has(action)) {
        throw new Error(
          `${evalCase.id} both requires and forbids action ${action}`,
        );
      }
    }
    // An alternative list passes with any one of its actions, so only a list
    // whose every action is forbidden leaves the case unpassable.
    const alternatives = evalCase.expected.requiredAnyActions ?? [];
    if (alternatives.length && alternatives.every((action) => forbiddenActions.has(action)))
      throw new Error(`${evalCase.id} accepts only forbidden actions ${alternatives.join(", ")}`);
    // A sequence or a positive minimum count needs the action recorded, so
    // forbidding it leaves the case unpassable.
    for (const action of [
      ...(evalCase.expected.requiredActionSequence ?? []),
      ...Object.entries(evalCase.expected.minActionCounts ?? {})
        .filter(([, minimum]) => (minimum ?? 0) > 0).map(([action]) => action as ActionName),
    ])
      if (forbiddenActions.has(action))
        throw new Error(`${evalCase.id} both requires and forbids action ${action}`);
    validateEnvironment(evalCase);
  }
}
