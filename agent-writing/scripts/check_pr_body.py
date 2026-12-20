#!/usr/bin/env python3
"""Count a pull request body's summary and details against the description guide's limits."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

sys.dont_write_bytecode = True  # Keep installed skill trees free of __pycache__.


# references/pr-descriptions.md owns these numbers and names.
SUMMARY_LIMIT = 500
DETAILS_LIMIT = 1200
DETAILS_LABEL = "details"
SECTIONS = ("Visual walkthrough", "How to test")

FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
HEADING = re.compile(r"^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
DETAILS_OPEN = re.compile(r"^ {0,3}<details\b[^>]*>", re.IGNORECASE)
DETAILS_CLOSE = re.compile(r"</details\s*>", re.IGNORECASE)
SUMMARY_TAG = re.compile(r"<summary\b[^>]*>(.*?)</summary\s*>", re.IGNORECASE | re.DOTALL)
TAG = re.compile(r"<[^>]+>")
# The review note: a rule with a blank line before and after it, then a plain
# line that opens with "Edit:" and names the commit it covers in code.
RULE = re.compile(r" {0,3}-{3,}[ \t]*")
CODE = re.compile(r"`([^`]+)`")
COMMIT = re.compile(r"[0-9a-fA-F]{4,40}")
REFERENCE = r"(?:(?:[\w.-]+/[\w.-]+)?#\d+|https://github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+)"
KEYWORD = r"(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)"
CLOSING_LINE = re.compile(
    rf"\s*{KEYWORD}:?\s+{REFERENCE}(?:\s*(?:,|and)\s*(?:{KEYWORD}:?\s+)?{REFERENCE})*\s*\.?\s*",
    re.IGNORECASE,
)


class CheckError(Exception):
    """The body could not be read, so nothing was counted."""


@dataclass
class Block:
    """A top-level details block: its first and last line, and whether it has a closing tag."""

    first: int
    last: int
    closed: bool


@dataclass
class Scan:
    """A body's lines as a Markdown reader takes them.

    `seen` holds each line with code fences and HTML comments blanked out,
    character for character, so a position in it is the same position in the
    source. `fenced` marks the lines of a code fence.
    """

    seen: list[str]
    fenced: list[bool]
    headings: list[tuple[int, int, str]] = field(default_factory=list)
    blocks: list[Block] = field(default_factory=list)


def blank_out(lines: list[str]) -> tuple[list[str], list[bool]]:
    """Each line with its fenced code and HTML comments replaced by spaces, and which lines are fenced."""
    seen: list[str] = []
    fenced: list[bool] = []
    fence: tuple[str, int] | None = None
    comment = False
    for line in lines:
        if fence:
            closing = FENCE.match(line)
            if closing and closing[1][0] == fence[0] and len(closing[1]) >= fence[1] and not closing[2].strip():
                fence = None
            seen.append(" " * len(line))
            fenced.append(True)
            continue
        opening = None if comment else FENCE.match(line)
        if opening:
            fence = (opening[1][0], len(opening[1]))
            seen.append(" " * len(line))
            fenced.append(True)
            continue
        parts: list[str] = []
        position = 0
        while position < len(line):
            if comment:
                end = line.find("-->", position)
                stop = len(line) if end < 0 else end + 3
                parts.append(" " * (stop - position))
                comment = end < 0
            else:
                start = line.find("<!--", position)
                stop = len(line) if start < 0 else start
                parts.append(line[position:stop])
                comment = start >= 0
            position = stop
        seen.append("".join(parts))
        fenced.append(False)
    return seen, fenced


def scan(lines: list[str]) -> Scan:
    """Find the headings and details blocks that sit outside code, comments and other details blocks."""
    seen, fenced = blank_out(lines)
    found = Scan(seen, fenced)
    depth = 0
    opened = 0
    for index, line in enumerate(seen):
        if not line.strip():
            continue
        opens = bool(DETAILS_OPEN.match(line))
        if opens:
            if depth == 0:
                opened = index
            depth += 1
        for _ in DETAILS_CLOSE.finditer(line):
            if depth:
                depth -= 1
                if depth == 0:
                    found.blocks.append(Block(opened, index, True))
        heading = HEADING.match(line)
        if heading and depth == 0 and not opens:
            found.headings.append((index, len(heading[1]), heading[2].strip()))
    if depth:
        found.blocks.append(Block(opened, len(lines) - 1, False))
    return found


def note_line(lines: list[str], found: Scan) -> int:
    """The line of the rule that opens the last review note, or the number of lines without one.

    A note is what `template-check` reads as one, at the top level: a `---`
    rule with a blank line before and after it, then a line that opens with
    `Edit:` and names a commit in code.
    """
    boxed = {index for block in found.blocks for index in range(block.first, block.last + 1)}
    start = len(lines)
    for rule, line in enumerate(lines):
        if rule in boxed or not RULE.fullmatch(line) or (rule and lines[rule - 1].strip()):
            continue
        edit = rule + 1
        while edit < len(lines) and not lines[edit].strip():
            edit += 1
        if edit == rule + 1 or edit == len(lines):
            continue
        opening = found.seen[edit]  # Blank where the line sits in code or a comment.
        if opening.lstrip().startswith("Edit:") and any(COMMIT.fullmatch(code) for code in CODE.findall(opening)):
            start = rule
    return start


def label(found: Scan, block: Block) -> str:
    """A details block's summary line as a reader sees it, in lower case."""
    summary = SUMMARY_TAG.search("\n".join(found.seen[block.first : block.last + 1]))
    return TAG.sub("", summary[1]).strip().lower() if summary else ""


def split(lines: list[str], found: Scan, block: Block) -> tuple[tuple[str, str], tuple[str, str]]:
    """A details block's content and what follows its closing tag on that line, each as source and as seen."""
    source = "\n".join(lines[block.first : block.last + 1])
    seen = "\n".join(found.seen[block.first : block.last + 1])
    summary = SUMMARY_TAG.search(seen)
    opening = DETAILS_OPEN.match(seen)
    start = summary.end() if summary else opening.end() if opening else 0
    closes = list(DETAILS_CLOSE.finditer(seen)) if block.closed else []
    end, after = (closes[-1].start(), closes[-1].end()) if closes else (len(seen), len(seen))
    return (source[start:end], seen[start:end]), (source[after:], seen[after:])


def counted(source: str, seen: str) -> int:
    """The characters of a piece of Markdown source, without its closing-keyword lines.

    A closing keyword in a code fence or an HTML comment is content: there it
    differs from what is seen, so it stays.
    """
    kept = [
        line
        for line, shown in zip(source.split("\n"), seen.split("\n"))
        if line != shown or not CLOSING_LINE.fullmatch(line)
    ]
    return len("\n".join(kept).strip())


def measure(body: str, sections: bool = True) -> dict[str, Any]:
    """Count the summary and the details block and list what breaks the guide."""
    lines = body.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    found = scan(lines)
    end = note_line(lines, found)
    headings = [heading for heading in found.headings if heading[0] < end]
    blocks = [block for block in found.blocks if block.first < end]

    # The summary's section starts after a leading heading and runs to the
    # next heading of that level or above; a subheading stays inside it.
    start, level = 0, 7
    if headings and all(not found.seen[index].strip() and not found.fenced[index] for index in range(headings[0][0])):
        start, level = headings[0][0] + 1, headings[0][1]
    later = [heading for heading in headings if heading[0] >= start]
    section_end = next((index for index, depth, _ in later if depth <= level), end)
    details = next(
        (block for block in blocks if start <= block.first < section_end and label(found, block) == DETAILS_LABEL),
        None,
    )

    def piece(first: int, last: int) -> tuple[str, str]:
        return "\n".join(lines[first:last]), "\n".join(found.seen[first:last])

    details_count: int | None = None
    if details is None:
        summary = counted(*piece(start, section_end))
    else:
        content, trailing = split(lines, found, details)
        rest = piece(min(details.last + 1, end), section_end)
        details_count = counted(*content)
        # Whatever else the section holds counts toward the summary, after the block too.
        summary = counted(*piece(start, details.first)) + counted(
            trailing[0] + "\n" + rest[0], trailing[1] + "\n" + rest[1]
        )

    problems: list[str] = []
    if summary > SUMMARY_LIMIT:
        problems.append(
            f"summary: {summary} characters, {summary - SUMMARY_LIMIT} over the limit of {SUMMARY_LIMIT}"
        )
    if details is None or details_count is None:
        problems.append("details: no <details> block with the summary line Details follows the summary")
    else:
        if details_count > DETAILS_LIMIT:
            problems.append(
                f"details: {details_count} characters, {details_count - DETAILS_LIMIT} over the limit of {DETAILS_LIMIT}"
            )
        if not details.closed:
            problems.append("details: the Details block has no closing </details> tag")
    if sections:
        names = [name.lower() for _, _, name in later]
        position = -1
        for section in SECTIONS:
            if section.lower() not in names:
                problems.append(f"section: no {section} heading")
            elif names.index(section.lower()) < position:
                problems.append(f"section: {section} comes before the section it follows")
            else:
                position = names.index(section.lower())
    return {
        "result": "problems" if problems else "ok",
        "summary": {"characters": summary, "limit": SUMMARY_LIMIT},
        "details": {"characters": details_count, "limit": DETAILS_LIMIT},
        "problems": problems,
    }


def live_body(number: int, repo: str | None) -> str:
    command = ["gh", "pr", "view", str(number), "--json", "body", "--jq", ".body"]
    if repo:
        command += ["--repo", repo]
    try:
        done = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", check=False)
    except (OSError, UnicodeDecodeError) as error:
        raise CheckError(f"cannot run gh: {error}") from error
    if done.returncode:
        raise CheckError(f"gh could not read pull request {number}: {done.stderr.strip()}")
    return done.stdout


def read_body(args: argparse.Namespace) -> str:
    if args.pr is not None:
        return live_body(args.pr, args.repo)
    try:
        if args.body == "-":
            return sys.stdin.read()
        return Path(args.body).read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise CheckError(f"cannot read {args.body}: {error}") from error


def parser() -> argparse.ArgumentParser:
    made = argparse.ArgumentParser(description=__doc__)
    source = made.add_mutually_exclusive_group(required=True)
    source.add_argument("--body", metavar="FILE", help="a draft body, or - for standard input")
    source.add_argument("--pr", metavar="N", type=int, help="a posted pull request's body, read with gh")
    made.add_argument("--repo", metavar="OWNER/REPO", help="the repository of --pr, outside its checkout")
    made.add_argument(
        "--other-sections",
        action="store_true",
        help="skip the Visual walkthrough and How to test headings, for a repository whose template requires "
        "other headings in their place; the two limits and the Details block are still checked",
    )
    made.add_argument("--json", action="store_true", help="print one JSON object")
    return made


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        result = measure(read_body(args), not args.other_sections)
    except CheckError as error:
        if args.json:
            print(json.dumps({"result": "operational-error", "error": str(error)}))
        else:
            print(f"operational-error: {error}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(result))
    else:
        summary, details = result["summary"], result["details"]
        print(f"summary: {summary['characters']} of {summary['limit']} characters")
        if details["characters"] is not None:
            print(f"details: {details['characters']} of {details['limit']} characters")
        for problem in result["problems"]:
            print(f"problem: {problem}")
        print(result["result"])
    return 1 if result["problems"] else 0


if __name__ == "__main__":
    sys.exit(main())
