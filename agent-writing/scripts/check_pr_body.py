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
HEADING = re.compile(r"^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
DETAILS_OPEN = re.compile(r"^ {0,3}<details\b[^>]*>", re.IGNORECASE)
DETAILS_CLOSE = re.compile(r"</details\s*>", re.IGNORECASE)
SUMMARY_TAG = re.compile(r"<summary\b[^>]*>(.*?)</summary\s*>", re.IGNORECASE | re.DOTALL)
TAG = re.compile(r"<[^>]+>")
# The review note: a rule with a blank line before and after it, then a plain
# line that opens with "Edit:" and names the head it covers in code.
NOTE = re.compile(r"(?:\A|\n)[ \t]*\n[ \t]{0,3}-{3,}[ \t]*\n[ \t]*\n[ \t]{0,3}Edit:[^\n]*`[^`\n]+`")
REFERENCE = r"(?:(?:[\w.-]+/[\w.-]+)?#\d+|https://github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+)"
KEYWORD = r"(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)"
CLOSING_LINE = re.compile(
    rf"\s*{KEYWORD}:?\s+{REFERENCE}(?:\s*(?:,|and)\s*(?:{KEYWORD}:?\s+)?{REFERENCE})*\s*\.?\s*",
    re.IGNORECASE,
)


class CheckError(Exception):
    """The body could not be read, so nothing was counted."""


@dataclass
class Scan:
    """What a body's lines are, read outside code fences and HTML comments."""

    headings: list[tuple[int, str]] = field(default_factory=list)
    blocks: list[tuple[int, int]] = field(default_factory=list)
    quiet: set[int] = field(default_factory=set)


def scan(lines: list[str]) -> Scan:
    """Find top-level headings and details blocks, and the lines that show nothing."""
    found = Scan()
    fence: tuple[str, int] | None = None
    comment = False
    depth = 0
    opened = 0
    for index, line in enumerate(lines):
        if fence:
            closing = FENCE.match(line)
            if closing and closing[1][0] == fence[0] and len(closing[1]) >= fence[1] and not closing[2].strip():
                fence = None
            continue
        if comment:
            found.quiet.add(index)
            comment = "-->" not in line
            continue
        if not line.strip():
            found.quiet.add(index)
            continue
        opening = FENCE.match(line)
        if opening:
            fence = (opening[1][0], len(opening[1]))
            continue
        if line.lstrip().startswith("<!--"):
            found.quiet.add(index)
            comment = "-->" not in line
            continue
        if DETAILS_OPEN.match(line):
            if depth == 0:
                opened = index
            depth += 1
        for _ in DETAILS_CLOSE.finditer(line):
            if depth:
                depth -= 1
                if depth == 0:
                    found.blocks.append((opened, index))
        heading = HEADING.match(line)
        if heading and depth == 0 and not DETAILS_OPEN.match(line):
            found.headings.append((index, heading[1].strip()))
    if depth:
        found.blocks.append((opened, len(lines) - 1))
    return found


def label(block: str) -> str:
    """A details block's summary line as a reader sees it, in lower case."""
    summary = SUMMARY_TAG.search(block)
    return TAG.sub("", summary[1]).strip().lower() if summary else ""


def inside(block: str) -> str:
    """A details block's content: what follows its summary line, up to its closing tag."""
    summary = SUMMARY_TAG.search(block)
    start = summary.end() if summary else DETAILS_OPEN.match(block).end()  # type: ignore[union-attr]
    closes = list(DETAILS_CLOSE.finditer(block))
    end = closes[-1].start() if closes else len(block)
    return block[start:end]


def counted(text: str) -> int:
    """The characters of a section's Markdown source, without closing-keyword lines."""
    kept = [line for line in text.split("\n") if not CLOSING_LINE.fullmatch(line)]
    return len("\n".join(kept).strip())


def measure(body: str, limits_only: bool = False) -> dict[str, Any]:
    """Count the summary and the details block and list what breaks the guide."""
    text = body.replace("\r\n", "\n").replace("\r", "\n")
    notes = list(NOTE.finditer(text))
    if notes:
        text = text[: notes[-1].start()]
    lines = text.split("\n")
    found = scan(lines)

    start = 0
    if found.headings and all(index in found.quiet for index in range(found.headings[0][0])):
        start = found.headings[0][0] + 1
    following = [index for index, _ in found.headings if index >= start]
    section_end = following[0] if following else len(lines)
    details: tuple[int, int] | None = None
    for first, last in found.blocks:
        if start <= first < section_end and label("\n".join(lines[first : last + 1])) == DETAILS_LABEL:
            details = (first, last)
            break
    summary_end = details[0] if details else section_end

    summary = counted("\n".join(lines[start:summary_end]))
    details_count = counted(inside("\n".join(lines[details[0] : details[1] + 1]))) if details else None

    problems: list[str] = []
    if summary > SUMMARY_LIMIT:
        problems.append(
            f"summary: {summary} characters, {summary - SUMMARY_LIMIT} over the limit of {SUMMARY_LIMIT}"
        )
    if details_count is not None and details_count > DETAILS_LIMIT:
        problems.append(
            f"details: {details_count} characters, {details_count - DETAILS_LIMIT} over the limit of {DETAILS_LIMIT}"
        )
    if not limits_only:
        if details is None:
            problems.append("details: no <details> block with the summary line Details follows the summary")
        names = [name.lower() for index, name in found.headings if index >= start]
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
        done = subprocess.run(command, capture_output=True, text=True, check=False)
    except OSError as error:
        raise CheckError(f"cannot run gh: {error}") from error
    if done.returncode:
        raise CheckError(f"gh could not read pull request {number}: {done.stderr.strip()}")
    return done.stdout


def read_body(args: argparse.Namespace) -> str:
    if args.pr is not None:
        return live_body(args.pr, args.repo)
    if args.body == "-":
        return sys.stdin.read()
    try:
        return Path(args.body).read_text(encoding="utf-8")
    except OSError as error:
        raise CheckError(f"cannot read {args.body}: {error}") from error


def parser() -> argparse.ArgumentParser:
    made = argparse.ArgumentParser(description=__doc__)
    source = made.add_mutually_exclusive_group(required=True)
    source.add_argument("--body", metavar="FILE", help="a draft body, or - for standard input")
    source.add_argument("--pr", metavar="N", type=int, help="a posted pull request's body, read with gh")
    made.add_argument("--repo", metavar="a private repository", help="the repository of --pr, outside its checkout")
    made.add_argument(
        "--limits-only",
        action="store_true",
        help="count the two limits and skip the section checks, for a repository whose template requires other headings",
    )
    made.add_argument("--json", action="store_true", help="print one JSON object")
    return made


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        result = measure(read_body(args), args.limits_only)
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
