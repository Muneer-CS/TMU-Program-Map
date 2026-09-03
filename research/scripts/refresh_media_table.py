"""Refresh only the reviewed 2026-2027 Media Production Table I evidence."""

from __future__ import annotations

import collections
import datetime
import argparse
import json
import tempfile
from pathlib import Path

import collect_calendar


ROOT = Path(__file__).resolve().parents[2]
SOURCE_URL = "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/"
EVIDENCE_FILES = [
    ROOT / "research/calendar-2026-2027/collected/program-tables/media-production-core-elective-table-i-opens-in-new-window.json",
    ROOT / "research/calendar-2026-2027/collected/program-tables-all/media-production-core-elective-table-i-opens-in-new-window-534b0ee309.json",
    ROOT / "research/calendar-2026-2027/collected/program-subpages-all/media-production-core-elective-table-i-534b0ee309.json",
]
REPORT_FILE = ROOT / "research/phase-4c/media-table-refresh-report.json"
EXPECTED_ADDED_BLOCKS = collections.Counter(
    [
        ("list_item", "RTA 210 ** Media History"),
        ("text", "* RTA 330 , RTA 802 and RTA 803 have a GPA weight of 2.00 and a course count of 2.00."),
        ("text", "** Available as a Table I course only to students admitted Fall 2026 and after."),
        ("text", "†Available as a Table I course only to students admitted Fall 2024 and before."),
    ]
)
EXPECTED_REMOVED_BLOCKS = collections.Counter(
    [
        (
            "text",
            "* RTA 330 , RTA 802 and RTA 803 have a GPA weight of 2.00 and a course count of 2.00. "
            "†Available as a Table I course only to students admitted Fall 2024 and before.",
        )
    ]
)


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def block_counter(page: dict) -> collections.Counter:
    return collections.Counter((block["kind"], block["text"]) for block in page["blocks"])


def serialise_counter(counter: collections.Counter) -> list[dict]:
    return [
        {"kind": kind, "text": text, "occurrences": count}
        for (kind, text), count in sorted(counter.items())
    ]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", help="Compare live semantics with the refreshed canonical evidence without writing")
    args = parser.parse_args()
    baselines = [load(path) for path in EVIDENCE_FILES]
    baseline = baselines[-1]
    assert all(page["source_url"] == SOURCE_URL for page in baselines)

    with tempfile.TemporaryDirectory(prefix="course-atlas-media-table-") as directory:
        temporary_path = Path(directory) / "media-table.json"
        collect_calendar.write_json(temporary_path, collect_calendar.extract_page(SOURCE_URL))
        refreshed = load(temporary_path)

    assert refreshed["source_url"] == SOURCE_URL, "The official request redirected unexpectedly"
    assert refreshed["title"] == "Media Production Core Elective Table I"
    assert len(refreshed["blocks"]) == 241

    if args.verify:
        assert all(len(page["blocks"]) == 241 for page in baselines)
        assert all("RTA 210" in page["course_codes_referenced"] for page in baselines)
        assert all(block_counter(page) == block_counter(refreshed) for page in baselines)
        print(json.dumps({
            "source_url": SOURCE_URL,
            "mode": "verify",
            "http_outcome": "200_no_redirect",
            "title": refreshed["title"],
            "semantic_blocks": len(refreshed["blocks"]),
            "course_references": len(refreshed["course_codes_referenced"]),
            "rta_210_fall_2026_and_after": True,
            "canonical_semantics_match_live": True,
        }, indent=2))
        return

    assert all(len(page["blocks"]) == 238 for page in baselines), "Canonical evidence is not the reviewed pre-refresh version"
    assert all("RTA 210" not in page["course_codes_referenced"] for page in baselines)
    assert set(refreshed["course_codes_referenced"]) - set(baseline["course_codes_referenced"]) == {"RTA 210"}
    assert set(baseline["course_codes_referenced"]) - set(refreshed["course_codes_referenced"]) == set()

    added_blocks = block_counter(refreshed) - block_counter(baseline)
    removed_blocks = block_counter(baseline) - block_counter(refreshed)
    assert added_blocks == EXPECTED_ADDED_BLOCKS, "Live added blocks differ from reviewed Phase 4B evidence"
    assert removed_blocks == EXPECTED_REMOVED_BLOCKS, "Live removed blocks differ from reviewed Phase 4B evidence"

    retrieved_at = datetime.datetime.now(datetime.UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    refreshed["retrieved_at"] = retrieved_at
    for path, old_page in zip(EVIDENCE_FILES, baselines, strict=True):
        collect_calendar.write_json(path, {**refreshed, "inventory_name": old_page["inventory_name"]})

    report = {
        "source_url": SOURCE_URL,
        "retrieved_at": retrieved_at,
        "http_outcome": "200_no_redirect",
        "title": refreshed["title"],
        "before": {
            "semantic_blocks": len(baseline["blocks"]),
            "course_references": len(baseline["course_codes_referenced"]),
            "source_sha256": baseline["source_sha256"],
        },
        "after": {
            "semantic_blocks": len(refreshed["blocks"]),
            "course_references": len(refreshed["course_codes_referenced"]),
            "source_sha256": refreshed["source_sha256"],
        },
        "added_course_references": ["RTA 210"],
        "removed_course_references": [],
        "added_blocks": serialise_counter(added_blocks),
        "removed_blocks": serialise_counter(removed_blocks),
        "scope": "Only the exact current Media Production Table I evidence; the stale 2021-2022 source is not rewritten or treated as equivalent.",
        "updated_files": [path.relative_to(ROOT).as_posix() for path in EVIDENCE_FILES],
    }
    collect_calendar.write_json(REPORT_FILE, report)
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
