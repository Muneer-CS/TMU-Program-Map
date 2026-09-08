"""Read-only semantic comparison of Phase 5's critical official sources."""

from __future__ import annotations

import collections
import concurrent.futures
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research/scripts"))
import collect_calendar  # noqa: E402


SOURCES = [
    ("media_current", "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/"),
    ("media_program", "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/"),
    ("computer_science_program", "https://www.torontomu.ca/calendar/2026-2027/programs/science/computer_sci/"),
    ("computer_science_table", "https://www.torontomu.ca/calendar/2026-2027/programs/science/computer_sci/table_i/"),
    ("lower_liberal", "https://www.torontomu.ca/calendar/2026-2027/liberal-studies/table_a/"),
    ("upper_liberal", "https://www.torontomu.ca/calendar/2026-2027/liberal-studies/table_b/"),
    ("open_electives", "https://www.torontomu.ca/calendar/2026-2027/open-electives/"),
    ("physics_minor", "https://www.torontomu.ca/calendar/2026-2027/minors/physics_minor/"),
    ("biology_minor", "https://www.torontomu.ca/calendar/2026-2027/minors/biology_minor/"),
    ("curatorial_minor", "https://www.torontomu.ca/calendar/2026-2027/minors/curatorial_minor/"),
]
STALE_MEDIA = "https://www.torontomu.ca/calendar/2021-2022/programs/fcad/media/table_i/"


def block_counter(page: dict) -> collections.Counter:
    return collections.Counter((block["kind"], block["text"]) for block in page["blocks"])


def find_canonical(url: str) -> dict | None:
    collected = ROOT / "research/calendar-2026-2027/collected"
    candidates = []
    for path in collected.rglob("*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
        if isinstance(data, dict) and data.get("source_url") == url and "blocks" in data:
            candidates.append((path, data))
    if not candidates:
        return None
    candidates.sort(key=lambda item: ("-all" in item[0].as_posix(), len(item[0].as_posix())))
    return candidates[0][1]


def compare(item: tuple[str, str]) -> dict:
    name, url = item
    live = collect_calendar.extract_page(url)
    canonical = find_canonical(url)
    return {
        "name": name,
        "requested_url": url,
        "final_url": live["source_url"],
        "title": live["title"],
        "semantic_blocks": len(live["blocks"]),
        "course_references": len(live["course_codes_referenced"]),
        "canonical_semantics_match_live": canonical is not None and block_counter(canonical) == block_counter(live),
        "canonical_course_references_match_live": canonical is not None and set(canonical["course_codes_referenced"]) == set(live["course_codes_referenced"]),
        "course_references_added_since_collection": sorted(set(live["course_codes_referenced"]) - set(canonical["course_codes_referenced"])) if canonical else [],
        "course_references_removed_since_collection": sorted(set(canonical["course_codes_referenced"]) - set(live["course_codes_referenced"])) if canonical else [],
    }


def main() -> None:
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
        results = list(executor.map(compare, SOURCES))
    stale = collect_calendar.extract_page(STALE_MEDIA)
    media_final_url, media_html = collect_calendar.fetch(SOURCES[1][1])
    media_parser = collect_calendar.MainContentParser(media_final_url)
    media_parser.feed(media_html)
    current = next(result for result in results if result["name"] == "media_current")
    media_program = next(result for result in results if result["name"] == "media_program")
    output = {
        "mode": "read_only_live_verification",
        "sources": results,
        "stale_media_source": {
            "requested_url": STALE_MEDIA,
            "final_url": stale["source_url"],
            "title": stale["title"],
            "semantic_blocks": len(stale["blocks"]),
            "course_references": len(stale["course_codes_referenced"]),
            "is_distinct_from_current_table": (
                stale["source_url"] != current["final_url"]
                and len(stale["blocks"]) != current["semantic_blocks"]
            ),
            "linked_from_live_2026_2027_media_program": any(link["url"] == STALE_MEDIA for link in media_parser.all_links),
        },
        "all_current_semantics_match_canonical": all(result["canonical_semantics_match_live"] for result in results),
        "all_current_course_references_match_canonical": all(result["canonical_course_references_match_live"] for result in results),
    }
    assert media_program["canonical_semantics_match_live"]
    assert output["stale_media_source"]["is_distinct_from_current_table"]
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
