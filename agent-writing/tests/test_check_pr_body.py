import contextlib
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT_PATH = Path(__file__).parents[1] / "scripts" / "check_pr_body.py"
SPEC = importlib.util.spec_from_file_location("check_pr_body", SCRIPT_PATH)
assert SPEC and SPEC.loader
CHECK = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = CHECK  # dataclasses reads the module of a class from sys.modules
SPEC.loader.exec_module(CHECK)

NOTE = "\n---\n\nEdit: `1a2b3c4` reviewed\n\n- Code review: none open.\n- CI: every run passed on `1a2b3c4`.\n"
MISSING_DETAILS = "details: no <details> block with the summary line Details follows the summary"


def body(
    summary: str = "The export dropped the last order. It now writes every order.",
    details: str | None = "The page size was read before the filter.",
    heading: str = "## What changed",
    closes: str = "Closes #12\n\n",
    sections: str = "## Visual walkthrough\n\nA table.\n\n## How to test\n\n- Run the export. Expected: 40 rows.\n",
    note: str = NOTE,
) -> str:
    block = "" if details is None else f"<details>\n<summary>Details</summary>\n\n{details}\n\n</details>\n\n"
    return f"{heading}\n\n{summary}\n\n{closes}{block}{sections}{note}"


def run(argv: list[str], stdin: str = "") -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        original = CHECK.sys.stdin
        CHECK.sys.stdin = io.StringIO(stdin)
        try:
            code = CHECK.main(argv)
        finally:
            CHECK.sys.stdin = original
    return code, out.getvalue(), err.getvalue()


class CountTests(unittest.TestCase):
    def test_counts_the_summary_and_the_details_block(self):
        result = CHECK.measure(body(summary="x" * 120, details="y" * 340))

        self.assertEqual(result["result"], "ok")
        self.assertEqual(result["summary"], {"characters": 120, "limit": 500})
        self.assertEqual(result["details"], {"characters": 340, "limit": 1200})
        self.assertEqual(result["problems"], [])

    def test_a_section_at_its_limit_passes_and_one_character_more_fails(self):
        at = CHECK.measure(body(summary="x" * 500, details="y" * 1200))
        over = CHECK.measure(body(summary="x" * 501, details="y" * 1201))

        self.assertEqual(at["problems"], [])
        self.assertEqual(
            over["problems"],
            [
                "summary: 501 characters, 1 over the limit of 500",
                "details: 1201 characters, 1 over the limit of 1200",
            ],
        )

    def test_every_line_of_a_section_is_counted(self):
        result = CHECK.measure(body(summary="one\ntwo\n\nthree", details="- four\n- five\n\nsix"))
        late = CHECK.measure(body(summary="x\n" + "x" * 499, details="y\n\n" + "y" * 1198))

        self.assertEqual(result["summary"]["characters"], 14)
        self.assertEqual(result["details"]["characters"], 18)
        self.assertEqual(
            late["problems"],
            [
                "summary: 501 characters, 1 over the limit of 500",
                "details: 1201 characters, 1 over the limit of 1200",
            ],
        )

    def test_closing_lines_headings_tags_and_the_review_note_are_not_counted(self):
        plain = CHECK.measure(body(summary="x" * 100, details="y" * 200, closes="", note=""))
        dressed = CHECK.measure(
            body(
                summary="x" * 100,
                details="y" * 200 + "\n\nFixes #9",
                closes="Closes #12\nFixes https://github.com/octocat/Hello-World/issues/8, resolves #4 and closes octocat/Hello-World#5\n\n",
            )
        )

        self.assertEqual(plain["summary"]["characters"], 100)
        self.assertEqual(plain["details"]["characters"], 200)
        self.assertEqual(dressed["summary"]["characters"], 100)
        self.assertEqual(dressed["details"]["characters"], 200)

    def test_a_sentence_that_opens_with_a_closing_keyword_is_counted(self):
        sentence = "Fixes #12 by reading the page size after the filter."

        result = CHECK.measure(body(summary=sentence, closes=""))

        self.assertEqual(result["summary"]["characters"], len(sentence))

    def test_a_closing_keyword_shown_in_code_or_a_comment_is_counted(self):
        fenced = "x" * 480 + "\n\n```text\nCloses #12345678901234567890\n```"
        comment = "y" * 1180 + "\n\n<!--\nCloses #12345678901234567890\n-->"

        result = CHECK.measure(body(summary=fenced, details=comment))

        self.assertEqual(
            result["problems"],
            [
                f"summary: {len(fenced)} characters, {len(fenced) - 500} over the limit of 500",
                f"details: {len(comment)} characters, {len(comment) - 1200} over the limit of 1200",
            ],
        )

    def test_the_templates_own_first_heading_stands_for_what_changed(self):
        text = "<!-- markdownlint-disable MD041 -->\n" + body(summary="x" * 77, heading="## Summary")

        result = CHECK.measure(text)

        self.assertEqual(result["summary"]["characters"], 77)
        self.assertEqual(result["problems"], [])

    def test_a_body_that_opens_with_text_counts_it_as_the_summary(self):
        text = "x" * 60 + "\n\n" + body(summary="", heading="", closes="")

        self.assertEqual(CHECK.measure(text)["summary"]["characters"], 60)

    def test_windows_line_ends_count_as_one_character(self):
        windows = CHECK.measure(body(summary="one\ntwo", details="three\nfour").replace("\n", "\r\n"))

        self.assertEqual(windows["summary"]["characters"], 7)
        self.assertEqual(windows["details"]["characters"], 10)
        self.assertEqual(windows["problems"], [])

    def test_a_subheading_stays_inside_the_summary(self):
        summary = "Short.\n\n### Compatibility\n\nNothing changes for a caller."

        result = CHECK.measure(body(summary=summary, details="y" * 40))

        self.assertEqual(result["summary"]["characters"], len(summary))
        self.assertEqual(result["details"]["characters"], 40)
        self.assertEqual(result["problems"], [])

    def test_text_between_the_details_block_and_the_next_section_counts_toward_the_summary(self):
        text = body(summary="x" * 6, details="y" * 4, closes="").replace(
            "</details>\n\n", "</details> " + "w" * 100 + "\n\n" + "z" * 400 + "\n\n"
        )

        result = CHECK.measure(text)

        self.assertEqual(result["summary"]["characters"], 6 + 100 + 2 + 400)
        self.assertEqual(result["details"]["characters"], 4)
        self.assertEqual(result["problems"], ["summary: 508 characters, 8 over the limit of 500"])


class ReviewNoteTests(unittest.TestCase):
    def test_a_review_note_shown_in_code_does_not_end_the_body(self):
        example = "```markdown\n\n---\n\nEdit: `1a2b3c4` reviewed\n\n- CI: passed.\n```"
        shown = f"## Visual walkthrough\n\n{example}\n\n## How to test\n\n- Run the export. Expected: 40 rows.\n"

        result = CHECK.measure(body(details="The note reads:\n\n" + example, sections=shown, note=""))

        self.assertEqual(result["details"]["characters"], len("The note reads:\n\n" + example))
        self.assertEqual(result["problems"], [])

    def test_a_review_note_inside_the_details_block_or_a_comment_does_not_end_the_body(self):
        inside = "Why.\n\n---\n\nEdit: `1a2b3c4` reviewed"
        comment = "Short.\n\n<!--\n\n---\n\nEdit: `1a2b3c4` reviewed\n-->"

        result = CHECK.measure(body(summary=comment, details=inside, note=""))

        self.assertEqual(result["summary"]["characters"], len(comment))
        self.assertEqual(result["details"]["characters"], len(inside))
        self.assertEqual(result["problems"], [])

    def test_a_rule_that_opens_no_review_note_is_content(self):
        prose = "x" * 30 + "\n\n---\n\nEdit: the page size, then the filter.\n\n" + "x" * 30
        named = "x" * 30 + "\n\n---\n\nEdit: `config.yml` now takes the value.\n\n" + "x" * 30
        tight = "x" * 30 + "\n---\n\nEdit: `1a2b3c4` reviewed\n\n" + "x" * 30
        close = "x" * 30 + "\n\n---\nEdit: `1a2b3c4` reviewed\n\n" + "x" * 30
        code = "x" * 30 + "\n\n---\n\n```\nexport\n```\nEdit: `1a2b3c4` reviewed\n\n" + "x" * 30

        for ruled in (prose, named, tight, close, code):
            with self.subTest(ruled=ruled):
                result = CHECK.measure(body(summary=ruled, note=""))

                self.assertEqual(result["summary"]["characters"], len(ruled))
                self.assertEqual(result["problems"], [])

    def test_the_last_review_note_ends_the_body(self):
        sections = "## Visual walkthrough\n\nA table.\n\n## How to test\n\n- Run the export. Expected: 40 rows.\n"
        text = body(sections="", note="") + "\n---\n\nEdit: `0000` first\n\n" + sections + NOTE
        after = text + "\n## Extra\n\n" + "x" * 900 + "\n"
        early = body(summary="Short.", sections="", note=NOTE) + "\n" + sections

        self.assertEqual(CHECK.measure(text)["problems"], [])
        self.assertEqual(CHECK.measure(after)["problems"], [])
        self.assertEqual(
            CHECK.measure(early)["problems"],
            ["section: no Visual walkthrough heading", "section: no How to test heading"],
        )

    def test_a_comment_at_the_rule_or_in_its_opening_line_leaves_no_review_note(self):
        sections = "\n## Visual walkthrough\n\n## How to test\n"
        between = "\n---\n\n<!-- for the reviewer -->\n\nEdit: `1a2b3c4` reviewed\n"
        around = "\n--- <!--\n\nEdit: `1a2b3c4` reviewed\n-->\n"
        commit = "\n---\n\nEdit: <!-- `1a2b3c4` --> reviewed\n"

        for note in (between, around, commit):
            with self.subTest(note=note):
                self.assertEqual(CHECK.measure(body(sections="", note=note) + sections)["problems"], [])

    def test_a_body_that_is_only_a_review_note_has_no_summary(self):
        result = CHECK.measure("---\n\nEdit: `1a2b3c4` reviewed\n\n" + "x" * 600 + "\n")

        self.assertEqual(result["summary"]["characters"], 0)


class StructureTests(unittest.TestCase):
    def test_a_body_without_the_structure_names_each_missing_part(self):
        result = CHECK.measure("## Summary\n\n" + "x" * 2587 + "\n\nCloses #3\n" + NOTE)

        self.assertEqual(result["result"], "problems")
        self.assertEqual(result["details"]["characters"], None)
        self.assertEqual(
            result["problems"],
            [
                "summary: 2587 characters, 2087 over the limit of 500",
                MISSING_DETAILS,
                "section: no Visual walkthrough heading",
                "section: no How to test heading",
            ],
        )

    def test_other_sections_skips_the_two_headings_and_keeps_the_rest(self):
        text = "## Summary\n\n" + "x" * 501 + "\n\n## Screenshot\n\nOne.\n\n## Testing\n\nSteps.\n"
        block = "<details>\n<summary>Details</summary>\n\n" + "y" * 1201 + "\n\n</details>\n\n"

        self.assertEqual(
            CHECK.measure(text, sections=False)["problems"],
            ["summary: 501 characters, 1 over the limit of 500", MISSING_DETAILS],
        )
        self.assertEqual(
            CHECK.measure(text.replace("## Screenshot", block + "## Screenshot"), sections=False)["problems"],
            [
                "summary: 501 characters, 1 over the limit of 500",
                "details: 1201 characters, 1 over the limit of 1200",
            ],
        )

    def test_a_details_block_without_its_closing_tag_is_reported(self):
        text = body(details="Why.", note="").replace("</details>\n\n", "")

        result = CHECK.measure(text)

        self.assertEqual(
            result["problems"],
            [
                "details: the Details block has no closing </details> tag",
                "section: no Visual walkthrough heading",
                "section: no How to test heading",
            ],
        )

    def test_sections_out_of_order_are_reported(self):
        text = body(sections="## How to test\n\n- A step.\n\n## Visual walkthrough\n\nA table.\n")

        self.assertEqual(
            CHECK.measure(text)["problems"],
            ["section: How to test comes before the section it follows"],
        )

    def test_another_collapsed_block_in_the_summary_counts_toward_it(self):
        extra = "<details>\n<summary>More</summary>\n\n" + "z" * 600 + "\n\n</details>"
        summary = "x" * 100 + "\n\n" + extra

        result = CHECK.measure(body(summary=summary))

        self.assertEqual(
            result["problems"],
            [f"summary: {len(summary)} characters, {len(summary) - 500} over the limit of 500"],
        )

    def test_a_details_block_in_a_later_section_is_not_the_details_block(self):
        later = "## Visual walkthrough\n\n<details>\n<summary>Details</summary>\n\nA log.\n\n</details>\n\n## How to test\n\n- A step.\n"

        result = CHECK.measure(body(details=None, sections=later))

        self.assertEqual(result["details"]["characters"], None)
        self.assertEqual(result["problems"], [MISSING_DETAILS])

    def test_structure_inside_code_and_comments_is_content(self):
        fenced = "```markdown\n## Visual walkthrough\n<details>\n<summary>Details</summary>\n```"
        comment = "<!--\n## How to test\n-->"

        result = CHECK.measure(body(summary="Shown:\n\n" + fenced + "\n\n" + comment, details="y"))

        self.assertEqual(result["details"]["characters"], 1)
        self.assertEqual(result["summary"]["characters"], len("Shown:\n\n" + fenced + "\n\n" + comment))
        self.assertEqual(result["problems"], [])

    def test_a_summary_tag_in_a_comment_does_not_name_the_block(self):
        hint = "<!-- Example: <summary>Example</summary> -->"
        text = body(details="Why.").replace("<details>\n", "<details>\n" + hint + "\n")
        only = body(details="Why.").replace("<summary>Details</summary>", "<!-- <summary>Details</summary> -->")

        result = CHECK.measure(text)

        self.assertEqual(result["details"]["characters"], 4)
        self.assertEqual(result["problems"], [])
        self.assertEqual(CHECK.measure(only)["problems"], [MISSING_DETAILS])


class CommandTests(unittest.TestCase):
    def test_a_draft_within_the_limits_exits_0(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "body.md"
            path.write_text(body(summary="x" * 472, details="y" * 1134), encoding="utf-8")

            code, out, _ = run(["--body", str(path)])

        self.assertEqual(code, 0)
        self.assertEqual(out, "summary: 472 of 500 characters\ndetails: 1134 of 1200 characters\nok\n")

    def test_a_draft_over_a_limit_exits_1_and_names_it(self):
        code, out, _ = run(["--body", "-"], stdin=body(summary="x" * 5681))

        self.assertEqual(code, 1)
        self.assertIn("problem: summary: 5681 characters, 5181 over the limit of 500\n", out)
        self.assertTrue(out.endswith("problems\n"))

    def test_other_sections_is_a_flag_of_the_command(self):
        text = body(sections="## Screenshot\n\nOne.\n")

        self.assertEqual(run(["--body", "-"], stdin=text)[0], 1)
        self.assertEqual(run(["--body", "-", "--other-sections"], stdin=text)[0], 0)

    def test_json_prints_the_same_result(self):
        code, out, _ = run(["--body", "-", "--json"], stdin=body(summary="x" * 501))

        self.assertEqual(code, 1)
        self.assertEqual(
            json.loads(out),
            {
                "result": "problems",
                "summary": {"characters": 501, "limit": 500},
                "details": {"characters": 41, "limit": 1200},
                "problems": ["summary: 501 characters, 1 over the limit of 500"],
            },
        )

    def test_an_unreadable_draft_is_an_operational_error(self):
        code, out, err = run(["--body", "/nonexistent/body.md"])

        self.assertEqual(code, 2)
        self.assertEqual(out, "")
        self.assertIn("operational-error: cannot read /nonexistent/body.md", err)

    def test_a_draft_that_is_not_text_is_an_operational_error(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "body.png"
            path.write_bytes(b"\x89PNG\r\n\x1a\n\xff\xfe")

            code, out, _ = run(["--body", str(path), "--json"])

        self.assertEqual(code, 2)
        self.assertEqual(json.loads(out)["result"], "operational-error")
        self.assertIn(f"cannot read {path}", json.loads(out)["error"])

    def test_a_posted_body_is_read_with_gh(self):
        calls: list[list[str]] = []

        def fake(command, **options):
            calls.append(command)
            return subprocess.CompletedProcess(command, 0, stdout=body(summary="x" * 501), stderr="")

        original = CHECK.subprocess.run
        CHECK.subprocess.run = fake
        try:
            code, out, _ = run(["--pr", "7", "--repo", "octocat/Hello-World"])
        finally:
            CHECK.subprocess.run = original

        self.assertEqual(code, 1)
        self.assertEqual(calls, [["gh", "pr", "view", "7", "--json", "body", "--jq", ".body", "--repo", "octocat/Hello-World"]])
        self.assertIn("summary: 501 of 500 characters", out)

    def test_a_pull_request_gh_cannot_read_is_an_operational_error(self):
        def fake(command, **options):
            return subprocess.CompletedProcess(command, 1, stdout="", stderr="no pull requests found\n")

        original = CHECK.subprocess.run
        CHECK.subprocess.run = fake
        try:
            code, out, _ = run(["--pr", "7", "--json"])
        finally:
            CHECK.subprocess.run = original

        self.assertEqual(code, 2)
        self.assertEqual(
            json.loads(out),
            {"result": "operational-error", "error": "gh could not read pull request 7: no pull requests found"},
        )


if __name__ == "__main__":
    unittest.main()
