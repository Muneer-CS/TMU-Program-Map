import assert from "node:assert/strict";
import newMediaConversion from "../calendar-2026-2027/collected/program-tables/new-media-rta-nma-course-code-conversion.json" with { type: "json" };

const semester = /^(\d+)(?:st|nd|rd|th) Semester(?: \((Offered in [^)]+)\))?(?: (REQUIRED:))?$/i;
const grouped = /^(\d+)(?:st|nd|rd|th) & (\d+)(?:st|nd|rd|th) Semester$/i;

function section(record, title) {
  const start = record.blocks.findIndex((block) => block.kind === "heading" && block.level === 1 && block.text === title);
  assert.ok(start >= 0, `Missing official curriculum heading: ${title}`);
  const end = record.blocks.findIndex((block, index) => index > start && block.kind === "heading" && block.level === 1);
  return record.blocks.slice(start + 1, end < 0 ? undefined : end);
}

function periods(blocks) {
  const headings = blocks.map((block, index) => ({ block, index })).filter(({ block }) =>
    block.kind === "heading" && block.level === 2 && (semester.test(block.text) || grouped.test(block.text)));
  return headings.map(({ block, index }, ordinal) => ({
    heading: block.text,
    blocks: blocks.slice(index + 1, headings[ordinal + 1]?.index),
  }));
}

// The work schedule may be a heading or plain text, depending on the calendar.
function academicPeriods(blocks) {
  const schedule = blocks.findIndex(({ text }) =>
    /^(?:Sequencing of Academic and Work terms|The sequencing of academic and work terms is shown below:)/i.test(text));
  return periods(blocks.slice(0, schedule < 0 ? undefined : schedule));
}

function note(block) {
  return /^(?:[*†‡¶\uFFFD]|NOTE:|Students (?:must|require|are required|who fail)\b|No more than four years\b|(?:First|Last) offered\b|Revised curriculum (?:begins|last offered)\b)/i.test(block.text);
}

function sequence(id, path, label, period, compactBlock) {
  const numbered = period.heading.match(semester);
  const termNumbers = numbered ? [Number(numbered[1])] : period.heading.match(grouped).slice(1).map(Number);
  const semesters = numbered ? [{ number: termNumbers[0], curriculum_notes: numbered[2] ? [numbered[2]] : [], blocks: [] }] : [];
  const qualifiers = [];
  const periodBlocks = [];
  for (const block of period.blocks) {
    const marker = block.text.match(semester);
    if (marker && termNumbers.includes(Number(marker[1]))) {
      const number = Number(marker[1]);
      assert.ok(!semesters.some((term) => term.number === number), `${id} contains two versions of Semester ${number}`);
      const term = { number, curriculum_notes: marker[2] ? [marker[2]] : [], blocks: [] };
      if (marker[3]) term.blocks.push(compactBlock({ kind: "text", text: marker[3] }));
      semesters.push(term);
      continue;
    }
    if (!["text", "list_item", "heading"].includes(block.kind)) continue;
    const current = semesters.at(-1);
    if (!current && note(block) && !periodBlocks.length) {
      qualifiers.push(block.text);
      continue;
    }
    const compact = compactBlock(block);
    const multipleOpenElectives = block.text.match(/^OPEN ELECTIVES?: (Two|Three|Four) Open Electives\b/i);
    if (multipleOpenElectives) compact.selection_count = { two: 2, three: 3, four: 4 }[multipleOpenElectives[1].toLowerCase()];
    const item = note(block) || block.kind === "heading"
      ? { ...compact, kind: "curriculum_note", course_codes: [] } : compact;
    (current?.blocks ?? periodBlocks).push(item);
  }
  assert.ok(!semesters.length || !periodBlocks.length, `${id} has unassigned requirements before the first semester`);
  return {
    id, context: [label], qualifiers, path_key: path, path_label: label, audience_key: id, audience_label: label,
    period: period.heading, term_numbers: termNumbers, academic_years: [...new Set(termNumbers.map((number) => Math.ceil(number / 2)))],
    semesters, period_blocks: periodBlocks, display_mode: semesters.length ? "semester" : "published_period",
  };
}

function route(key, track, cohort, segments, lastTerm = 8) {
  return { key, track, cohort, lastTerm, segments };
}

function archiveSequences(archive, keys, path, label, compact, catalogueCodes) {
  return keys.flatMap((key) => {
    const evidence = archive[key];
    assert.ok(evidence, `Missing archived evidence for ${key}`);
    return periods(evidence.blocks).map((period, index) => ({
      ...sequence(`${key}-${index + 1}`, path, label, period, (block) => {
        const item = compact(block);
        const table = (block.links ?? []).find(({ url }) =>
          /\/(?:liberal-studies\/table_[ab]|open-electives?|open-elective-table|programs\/(?:fcad\/(?:interior|new_media|sport_media)|trsm\/business_tech)\/table_i|programs\/community\/planning\/table_i{1,3}|programs\/arts\/language\/table_i{1,2})\/$/.test(url)
          || (key.startsWith("btm-legacy-degree-") && /\/pg(?:1341|2320|2919)\.html$/.test(url)));
        const count = block.text.match(/:\s*(One|Two|Three|Four)\b/i)?.[1].toLowerCase();
        if (table && count) {
          return { ...item, archived_selection: { minimum: { one: 1, two: 2, three: 3, four: 4 }[count], source_url: table.url, reference_only: true } };
        }
        const code = block.kind === "list_item" ? item.course_codes[0] : null;
        return code && block.text.startsWith(code) && !catalogueCodes.has(code)
          ? { ...item, course_codes: [], archived_course: code } : item;
      }),
      source_url: evidence.source_url,
    }));
  });
}

function tableForReview(block, minimum, source_url, condition) {
  return { ...block, reviewed_table_selection: { minimum, source_url, condition } };
}

function curriculumNote(block) {
  return { ...block, kind: "curriculum_note", course_codes: [] };
}

function artsCoOpSchedule(item, history = false) {
  if (item.path_key.split("--")[0] !== "full-time-five-year-co-op-program") return item;
  const [first] = item.term_numbers;
  if (first === 3) {
    const notes = {
      3: [history ? "Year 2 Fall. WKT 150 follows in Year 2 Winter." : "Year 2 Fall. Complete SSH 104 before the first placement. WKT 150 follows in Year 2 Winter."],
      4: ["Year 3 Winter, after WKT 250 in Fall. WKT 350 follows in Spring/Summer. At least three work terms must be completed successfully."],
    };
    let semesters = item.semesters;
    if (semesters.length === 1 && semesters[0].number === 4) {
      const start = item.period_blocks.findIndex(({ text }) => /^3rd Semester Revised curriculum begins Fall 2026/.test(text));
      const end = item.period_blocks.findIndex(({ text }) => text === "4th Semester");
      assert.ok(start >= 0 && end > start, `${item.id}: missing English co-op semester markers`);
      notes[3].unshift(item.period_blocks[start].text.replace("3rd Semester ", ""));
      semesters = [{ number: 3, blocks: item.period_blocks.slice(start + 1, end) }, ...semesters];
    }
    assert.deepEqual(semesters.map(({ number }) => number), [3, 4]);
    return { ...item, qualifiers: [], semesters: semesters.map((term) => ({
      ...term, academic_year: term.number === 3 ? 2 : 3, curriculum_notes: notes[term.number],
      blocks: term.blocks.flatMap((block) => {
        if (!history && /^\*Students in the Co-op Program should take SSH ?104/.test(block.text)) return [];
        if (block.text === "OPEN ELECTIVE: One Open Elective.") return [{ ...block, text: "OPEN ELECTIVE: One Open Elective" }];
        return [block];
      }),
    })) };
  }
  if (first === 5 || first === 7) {
    const year = first === 5 ? 4 : 5;
    assert.ok(first !== 7 || !item.semesters.length, `${item.id}: work schedule cannot split the grouped final year`);
    const period_blocks = history ? item.period_blocks.map((block) => {
      if (!/^CORE ELECTIVE:\s*Four courses from Table II/.test(block.text)) return block;
      const link = block.links?.find(({ url }) => url === "https://www.torontomu.ca/calendar/2026-2027/programs/arts/history/table_ii/");
      assert.ok(link, "Missing History Table II source");
      return tableForReview(block, 4, link.url, "The ten-course total has a first-group maximum of three and a second-group minimum of seven. The HST substitution rules apply.");
    }) : item.period_blocks;
    return { ...item, academic_years: [year], period_blocks,
      semesters: item.semesters.map((term) => ({ ...term, academic_year: year })) };
  }
  return item;
}

function repairGeographicCoOp(record, original, compact) {
  const key = "full-time-five-year-co-op-program-for-students-admitted-fall-2024-and-after";
  const coOpHeading = "Full-Time, Five-Year Co-op Program (for students admitted Fall 2024 and after)";
  const thirdYear = periods(section(record, coOpHeading)).find(({ heading }) => heading === "5th & 6th Semester");
  assert.ok(thirdYear, "Missing published Geographic Analysis co-op Semesters 5 and 6");
  const prior = original.find((item) => item.path_key === key && item.term_numbers[0] === 5);
  const [five, six] = sequence(prior.id, key, prior.path_label, thirdYear, compact).semesters;
  assert.deepEqual([five?.number, six?.number], [5, 6]);
  const notes = [
    ["Year 3 Fall. WKT 150 precedes Semester 5 in Year 2 Spring/Summer. WKT 250 follows Semester 5 in Year 3 Winter."],
    ["Year 4 Winter, after WKT 350 in Fall. WKT 450 in Spring/Summer is optional. Co-op graduation requires at least three successful work terms."],
  ];
  return { sequences: original.map((item) => {
    if (item === prior) return {
      ...item, display_mode: "semester", semesters: [five, six].map((term, index) => ({
        ...term, academic_year: 3 + index, curriculum_notes: notes[index],
      })),
    };
    if (item.path_key.startsWith(key) && item.term_numbers[0] === 7) return {
      ...item, path_key: key + "--fall-2024-after", academic_years: [5],
      qualifiers: [...item.qualifiers, "Grouped Year 5 academic requirements."],
    };
    if (item.path_key === key && item.term_numbers[0] === 3) return {
      ...item, qualifiers: ["WKT 150 follows this academic period in Year 2 Spring/Summer."],
    };
    return item;
  }) };
}

function reviewHistoryPolitics(record, original, compact) {
  const tableII = record.source_url + "table_ii/";
  return { sequences: original.map((item) => ({
    ...item, period_blocks: item.period_blocks.flatMap((block) => {
      if (block.text === "One course from Table I (Humanities). One course from Table I (Social Sciences).") {
        return [{ ...block, reviewed_table_groups: {
          source_url: record.source_url + "table_i/", condition: "HIS, HST and POG courses are excluded from Table I.",
        } }];
      }
      if (/^SSH 301 .* OR POG 231 /.test(block.text)) {
        return ["REQUIRED GROUP: One course from the following:", "SSH 301", "POG 231"].map((text) => compact({ kind: "text", text }));
      }
      if (/^REQUIRED: CORE ELECTIVE: One of the following:/.test(block.text)) {
        return [compact({ kind: "text", text: "CORE ELECTIVE: One of the following:" })];
      }
      const group = block.text.match(/Table II \((History|Politics and Governance)\)/)?.[1];
      if (!group) return [block];
      assert.ok(block.links?.some(({ url }) => url === tableII), "Missing double-major Table II");
      const count = /Four courses/.test(block.text) ? 4 : /Three courses/.test(block.text) ? 3 : 2;
      return [tableForReview(block, count, tableII,
        `Use the ${group} section. The overall Table II totals are five History and eight Politics and Governance courses, including at least three 400-level POG courses.`)];
    }),
  })) };
}

function reviewHospitality(record, original, compact) {
  const coOpHeading = "Full-Time, Five-Year Co-op Program (for students admitted Fall 2024 and after)";
  const coOpThirdYear = periods(section(record, coOpHeading)).find(({ heading }) => heading === "5th & 6th Semester");
  assert.ok(coOpThirdYear, "Missing Hospitality co-op third year");
  const season = /^(5th|6th) Semester \(Offered in (Winter|Fall) Only\) (Begins (?:Winter|Fall) \d{4}\.)$/;
  const splitSeason = (block) => {
    const marker = block.text.match(season);
    return marker ? [{ ...block, text: `${marker[1]} Semester (Offered in ${marker[2]} Only)` }, { ...block, text: marker[3] }] : [block];
  };
  const coOpSchedule = {
    4: [2, "Work Term I follows in Spring/Summer (WKT 112 or WKT 100)."],
    5: [3, "Work Term II precedes Semester 5 in Fall (WKT 212 or WKT 200)."],
    6: [4, "Work Terms III and IV follow in Winter and Spring/Summer (WKT 312 or WKT 300, then WKT 412 or WKT 400)."],
    7: [5, "Co-op graduation requires at least three successfully completed work terms."],
    8: [5],
  };
  return { sequences: original.map((item) => {
    if (!item.path_key.includes("for-students-admitted-fall-2024-and-after")) return item;
    const coOp = item.context.includes(coOpHeading);
    const semesters = coOp && item.term_numbers[0] === 5
      ? sequence(item.id, item.path_key, item.path_label, { ...coOpThirdYear, blocks: coOpThirdYear.blocks.flatMap(splitSeason) }, compact).semesters
      : item.semesters;
    const finalPair = /^(?:HTA 708|HTR 941)\s*†/;
    return { ...item, display_mode: "semester", period_blocks: [],
      qualifiers: item.qualifiers.filter((qualifier) => /^Revised curriculum begins/.test(qualifier)),
      semesters: semesters.map((term) => {
        const [year, workNote] = coOp ? coOpSchedule[term.number] ?? [] : [];
        const notes = [...(term.curriculum_notes ?? []), ...(workNote ? [workNote] : [])];
        let blocks = term.blocks.flatMap((block) => {
          if (/^Begins (?:Winter|Fall) \d{4}\.$/.test(block.text)) { notes.push(block.text); return []; }
          const combined = block.text.match(/^(CORE ELECTIVE: One course from Table I\s*\.) (OPEN ELECTIVE: One Open Elective)$/);
          if (combined) return [{ ...block, text: combined[1] }, compact({ kind: "text", text: combined[2] })];
          if (/^OPEN ELECTIVE:\s*Two Open Electives\.?$/.test(block.text)) return [{ ...block, selection_count: 2 }];
          if (/^\*\s*HTH 100 or HTT 100|^†\s*Students will take both HTA 708 and HTR 941/.test(block.text)) return [curriculumNote(block)];
          return [block];
        });
        if (term.number >= 7) {
          assert.deepEqual(blocks.filter(({ text }) => finalPair.test(text)).map(({ text }) => text.slice(0, 7)), ["HTA 708", "HTR 941"]);
          blocks = [
            ...blocks.filter(({ text }) => !finalPair.test(text)),
            compact({ kind: "text", text: "REQUIRED GROUP: One course from the following:" }),
            compact({ kind: "text", text: "HTA 708" }), compact({ kind: "text", text: "HTR 941" }),
          ];
        }
        return { ...term, blocks, curriculum_notes: notes, ...(year ? { academic_year: year } : {}) };
      }),
    };
  }) };
}

function reviewPhotography(record, original, compact) {
  const legacyTable = record.source_url + "table_i/";
  const currentTables = ["photomedia_table_i/", "table_ii/"].map((path) => record.source_url + path);
  const reviewBlocks = (blocks, legacy) => blocks.flatMap((block) => {
    if (/^\*\s*MPS 420 and MPS 430 both have a GPA weight/.test(block.text)) return [curriculumNote(block)];
    if (!/^CORE ELECTIVE\s*:\s*One course from Table I\b/.test(block.text)) return [block];
    const urls = legacy ? [legacyTable] : currentTables;
    assert.deepEqual(block.links?.map(({ url }) => url), urls, "Photography Table I/II references changed");
    return [{ ...block, reviewed_table_selection: { minimum: 1, source_url: urls[0], additional_sources: urls.slice(1),
      condition: legacy
        ? "The curriculum lists one Table I choice here. Table I specifies three across Semesters 5–8. Confirm the additional course with TMU."
        : "Across the four core elective slots, complete two courses or equivalents from Table I and two from Table II. The planner does not enforce this split.",
    } }];
  });
  return { sequences: original.map((item) => {
    if (!item.path_key.includes("photography-media-arts")) return item;
    return { ...item, period_blocks: reviewBlocks(item.period_blocks, !item.semesters.length),
      semesters: item.semesters.map((term) => {
        const alternative = /^CSE 300 .* OR CSE 310 /;
        const blocks = reviewBlocks(term.blocks.filter(({ text }) => !alternative.test(text)), false);
        if (term.blocks.some(({ text }) => alternative.test(text))) {
          blocks.push(...["REQUIRED GROUP: One course from the following:", "CSE 300", "CSE 310"].map((text) => compact({ kind: "text", text })));
        }
        return { ...term, blocks };
      }) };
  }) };
}

function reviewPoliticsSociology(record, original, compact, archive) {
  const tableRules = "Eleven Table II courses in total, with at least eight POG courses including at least three at the 400 level, and at least two SOC courses. At most two double-asterisk courses may satisfy the 300-level requirement.";
  const currentPeriods = periods(section(record, "Full-Time, Four-Year Program"));
  const review = ({ heading, blocks }, item, source) => {
    const isArchive = source !== record.source_url;
    const tableI = source + "table_i/";
    const tableII = source + "table_ii/";
    const calendar = new URL("../../../", source).href;
    const openRules = calendar + (source.includes("/2023-2024/") ? "open-elective-table/" : "open-electives/");
    const liberal = (block, table) => {
      const url = calendar + `liberal-studies/table_${table}/`;
      assert.ok(block.links?.some((link) => link.url === url), "Missing double-major Liberal Studies table");
      const rewritten = compact({ ...block, text: `LIBERAL STUDIES: Two courses from Table ${table.toUpperCase()} - ${table === "a" ? "Lower" : "Upper"} Level Liberal Studies.` });
      return isArchive ? { ...rewritten, archived_selection: { minimum: 2, source_url: url, reference_only: true } } : rewritten;
    };
    const output = [];
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      const { text } = block;
      if (/^SSH 301 .* OR POG 231 /.test(text)) {
        output.push(...["REQUIRED GROUP: One course from the following:", "SSH 301", "POG 231"].map((text) => compact({ kind: "text", text })));
      } else if (/^REQUIRED GROUP 1:\s*One of the following pairs of two courses:/.test(text)) {
        const pairs = [{ code: "POG 230", group: "Sociology" }, { code: "SOC 411", group: "Politics and Governance" }];
        output.push(compact({ kind: "text", text: isArchive ? "REQUIRED GROUP 1: Complete one of the two paired options" : text }));
        for (const [offset, { code, group }] of pairs.entries()) {
          const pair = blocks[++index];
          assert.ok(pair.text.startsWith(code) && pair.text.includes(`Table II (${group})`) && pair.links?.some(({ url }) => url === tableII),
            `Unexpected Politics and Governance and Sociology pair in ${source}`);
          if (!isArchive) { output.push(compact(pair)); continue; }
          output.push(
            compact({ kind: "text", text: `Option ${offset + 1}: ${code} + ${group} Table II` }),
            compact({ kind: "list_item", text: code }),
            tableForReview(compact({ kind: "text", text: `One course from Table II (${group})` }), 1, tableII, `Use the ${group} section. ${tableRules}`),
          );
        }
      } else if (/^CORE ELECTIVE\/OPEN ELECTIVE\s*:.*LIBERAL STUDIES/.test(text)) {
        assert.ok([tableI, openRules].every((url) => block.links?.some((link) => link.url === url)), "Missing source for the mixed elective requirement");
        const elective = compact({ ...block, text: "CORE ELECTIVE/OPEN ELECTIVE: One course from Table I or one Open Elective" });
        output.push({ ...elective, reviewed_table_selection: { minimum: 1, source_url: tableI, additional_sources: [openRules],
          condition: "Choose one eligible course from the double-major Table I or meet the linked Open Elective rules." } }, liberal(block, "a"));
      } else if (/^Two courses from Table I .*\(Humanities\)/.test(text)) {
        assert.ok(block.links?.some(({ url }) => url === tableI), "Missing double-major Humanities Table I");
        assert.match(blocks[index - 1].text, /^REQUIRED GROUP 1\s*:\s*$/);
        if (isArchive) {
          output.pop();
          output.push(tableForReview(compact({ ...block, text: "REQUIRED GROUP 1: Two courses from Table I (Humanities)" }), 2, tableI,
            "Use the Humanities section. POG and SOC courses are excluded from Table I. Check any language placement-test requirements."));
        } else output.push(compact(block));
      } else if (/^CORE ELECTIVE:\s*(Four|Two) courses from Table II/.test(text)) {
        const subgroup = text.match(/Table II \((Politics and Governance|Sociology)\)/)?.[1];
        assert.ok(subgroup && block.links?.some(({ url }) => url === tableII), "Missing double-major Table II section");
        output.push(tableForReview(compact(block), text.includes("Four courses") ? 4 : 2, tableII, `Use the ${subgroup} section. ${tableRules}`));
      } else if (/^UPPER LIBERAL STUDIES:\s*Two courses from Table B/.test(text)) {
        output.push(liberal(block, "b"));
      } else if (/^OPEN ELECTIVES\s*:\s*Two Open Electives/.test(text)) {
        assert.ok(block.links?.some(({ url }) => url === openRules), "Missing double-major Open Elective rules");
        const choice = { ...compact(block), selection_count: 2 };
        output.push(isArchive ? { ...choice, archived_selection: { minimum: 2, source_url: openRules, reference_only: true } } : choice);
      } else {
        output.push(/^Note\s*:\s*A minimum of eight POG/.test(text) ? curriculumNote(compact(block)) : compact(block));
      }
    }
    return { ...item, period: heading, period_blocks: output, source_url: source };
  };
  assert.deepEqual(currentPeriods.map(({ heading }) => heading), original.map(({ period }) => period));
  const current = original.map((item, index) => review(currentPeriods[index], item, record.source_url));
  const archived = Object.entries(archive).filter(([key]) => key.startsWith("pog-soc-archive-")).map(([id, evidence]) => {
    const [period] = periods(evidence.blocks);
    const item = sequence(id, id, "Archived double-major curriculum", period, compact);
    return review(period, item, evidence.source_url);
  });
  return { sequences: [...current, ...archived] };
}

function reviewProfessionalCommunication(record, original, compact) {
  const table = record.source_url + "table_i/";
  const wkt = new URL("../../../courses/work-term/WKT/180/", record.source_url).href;
  const prep = new URL("../../../courses/communication/CMN/240/", record.source_url).href;
  return { sequences: original.map((item) => {
    if (!item.path_key.startsWith("full-time-five-year-co-op-program")) return item;
    const first = item.term_numbers[0];
    if (first === 5) return { ...item, academic_years: [4], period_blocks: item.period_blocks.map((block) =>
      /^OPEN ELECTIVE:\s*Three Open Electives/.test(block.text) ? { ...block, selection_count: 3 } : block) };
    return { ...item, semesters: item.semesters.map((term) => {
      const notes = [];
      let prepFound = false;
      const blocks = term.blocks.flatMap((block) => {
        if (/^First offered /.test(block.text)) {
          notes.push(block.text);
          return [];
        }
        if (/^\*Students in the Co-op Program should take CMN 240/.test(block.text)) return [];
        if (/^CORE ELECTIVE:\s*(One|Two) courses? from Table I\b/.test(block.text)) {
          assert.ok(block.links?.some(({ url }) => url === table), "Missing Professional Communication Table I");
          if (term.number === 3) {
            prepFound = true;
            return [compact({ kind: "list_item", text: "CMN 240 Co-op Preparation in The Creative School" })];
          }
          return [tableForReview(block, /^CORE ELECTIVE:\s*Two/.test(block.text) ? 2 : 1, table,
            "CMN 240 fills the Semester 3 slot. Internship and co-op cannot be combined. Single-asterisk courses are electives only for Fall 2025 and earlier. Double-asterisk courses cannot count again if used for a required group in Semesters 5–6.")];
        }
        if (/^OPEN ELECTIVE:\s*Two Open Electives/.test(block.text)) return [{ ...block, selection_count: 2 }];
        return [block];
      });
      if (term.number === 3) {
        assert.ok(prepFound, "Missing the Semester 3 co-op preparation slot");
        notes.push("Complete CMN 240, with departmental consent, in the Semester 3 Table I slot before WKT 180 in Year 2 Winter.");
      }
      if (term.number === 4) notes.push("Year 3 Winter, after WKT 280 in Fall. WKT 380 follows in Spring/Summer. Co-op requires completion of all three pass/fail work terms.");
      return { ...term, blocks, curriculum_notes: notes,
        academic_year: term.number >= 7 ? 5 : term.number === 4 ? 3 : Math.ceil(term.number / 2),
        ...(prepFound ? { archive_notes: [{ label: "Official Table I", url: table }, { label: "CMN 240 consent and preparation", url: prep }, { label: "WKT 180 prerequisites", url: wkt }] } : {}),
      };
    }) };
  }) };
}

function reviewArtsCoOp(record, original, compact, isPsychology) {
  const regular = original.slice(0, 4);
  const key = "full-time-five-year-co-op-program";
  const official = academicPeriods(section(record, "Full-Time, Five-Year Co-op Program"));
  assert.deepEqual(official.map(({ heading }) => heading), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
  const tableI = record.source_url + "table_i/";
  const tableII = record.source_url + "table_ii/";
  const coOp = official.map((period, index) => {
    const raw = sequence(original[index + 4].id, key, "Full-time co-op", period, compact);
    const reviewBlocks = (blocks) => blocks.flatMap((block) => {
      if (/^CORE ELECTIVE\/OPEN ELECTIVE:.*Table I/.test(block.text)) {
        return [compact({ kind: "list_item", text: "SSH 104 Co-op Program Preparation" })];
      }
      if (/^\*Students in the Co-op Program should take SSH 104/.test(block.text)) return [];
      if (/^REQUIRED GROUP 1: Four courses from Table I/.test(block.text)) {
        return [tableForReview(block, 4, tableI, "Choose at least two Humanities and two Social Science courses. At most two may come from any one subject area. Check the listed exclusions and placement tests.")];
      }
      const table = block.text.match(/^CORE ELECTIVE: (Two|Three|Four|Five) courses from Table II/);
      if (table) {
        assert.ok(block.links?.some(({ url }) => url === tableII));
        return [tableForReview(block, { Two: 2, Three: 3, Four: 4, Five: 5 }[table[1]], tableII, isPsychology
          ? "Ten Table II courses across the program, including one Advanced Seminar and nine other courses."
          : "Six Table II courses across the program, with at most two dagger-marked courses.")];
      }
      return [block];
    });
    const academic_years = [[1], [2, 3], [4], [5]][index];
    return { ...raw, academic_years, period_blocks: reviewBlocks(raw.period_blocks), semesters: raw.semesters.map((term) => {
      const third = term.number === 3;
      const notes = third
        ? ["Year 2 Fall. Complete SSH 104 in the Table I slot before the first placement (WKT 150, Year 2 Winter)."]
        : ["Year 3 Winter, after WKT 250 in Fall. WKT 350 follows in Spring/Summer. Co-op requires at least three successful work terms."];
      return { ...term, academic_year: third ? 2 : 3, curriculum_notes: notes, blocks: reviewBlocks(term.blocks),
        ...(third ? { archive_notes: [{ label: "Official Table I", url: tableI }] } : {}) };
    }) };
  });
  return { sequences: [...regular, ...coOp], routes: [
    route("full-time-four-year-program", "Full-time regular", null, regular.map(({ id }) => id)),
    route(key, "Full-time co-op", isPsychology ? "Fall 2025 and after" : null, coOp.map(({ id }) => id)),
  ] };
}

function reviewPublicHealth(record, original, compact) {
  const table = record.source_url + "pubhealth_core_tablei/";
  const current = (title, start, coOp) => academicPeriods(section(record, title)).map((period, index) => {
    const item = original[start + index];
    assert.equal(item.period, period.heading);
    const raw = sequence(item.id, item.path_key.split("--")[0], title, period, compact);
    return { ...raw, semesters: raw.semesters.map((term) => {
      const { number } = term;
      const notes = [];
      if (coOp && number === 5) notes.push("Year 3 Winter, after WKT 110 in Fall. WKT 210 follows in Spring/Summer.");
      if (coOp && number === 6) notes.push("Year 4 Fall. WKT 310 and WKT 410 follow in Winter and Spring/Summer. Work terms are graded pass/fail.");
      const blocks = term.blocks.map((block) => {
        if (/^REQUIRED GROUP 1\s*:.*ENH 66A\/B/.test(block.text)) {
          const evidence = period.blocks.find(({ text }) => text === block.text);
          const project = evidence?.links?.find(({ url }) => url.endsWith("/ENH/66A/"));
          const elective = evidence?.links?.find(({ url }) => url.endsWith("/open-electives/"));
          assert.ok(project && elective, "Missing Public Health field project or Open Elective source");
          return { ...block,
            reviewed_table_selection: { minimum: 1, source_url: project.url, additional_sources: [elective.url],
              condition: "ENH 66A/B spans Semesters 7–8 and requires enrolment permission. The alternative is one Open Elective in each semester. Confirm the two-term choice with the department." } };
        }
        if (/^CORE ELECTIVE\s*:.*Table I/.test(block.text)) {
          assert.ok(block.links?.some(({ url }) => url === table), "Missing Public Health Table I");
          return { ...block, text: block.text.replace(/^CORE ELECTIVE\s*:/, "CORE ELECTIVE:") };
        }
        if (/Revised curriculum begins/.test(block.text)) return curriculumNote(block);
        return block;
      });
      return { ...term, blocks, curriculum_notes: [...term.curriculum_notes, ...notes],
        academic_year: coOp && number >= 6 ? number === 6 ? 4 : 5 : Math.ceil(number / 2) };
    }) };
  });
  const regular = current("Full-Time, Four-Year Program (for students admitted Fall 2026 and after)", 6, false);
  const coOp = current("Full-Time, Five-Year Co-op Program (for students admitted Fall 2026 and after)", 10, true);
  const routeFor = (key, track, cohort, items, lastTerm = 8) =>
    route(key, track, cohort, items.map(({ id }) => id), lastTerm);
  return { sequences: [...original.slice(0, 6), ...regular, ...coOp, ...original.slice(14)], routes: [
    routeFor(regular[0].path_key, "Full-time regular", "Fall 2026 and after", regular),
    routeFor(coOp[0].path_key, "Full-time co-op", "Fall 2026 and after", coOp),
    routeFor(original[0].path_key, "Full-time regular", "Fall 2025 and before", original.slice(0, 3)),
    routeFor(original[3].path_key, "Full-time co-op", "Fall 2025 and before", original.slice(3, 6)),
    routeFor(original[15].path_key, "Two-year fast-track", "Fall 2026 and after", original.slice(15), 4),
    routeFor(original[14].path_key, "Two-year fast-track", "Fall 2025 and before", original.slice(14, 15), 4),
  ] };
}

function reviewSportMedia(record, original, compact, archive, catalogueCodes) {
  const reviewTerm = (term, legacy) => ({
    ...term, blocks: term.blocks.map((block) => {
      if (/^\* RTA \d+ has a course count/.test(block.text)) return curriculumNote(block);
      if (legacy && /^CORE ELECTIVE\s*:.*Table I/.test(block.text)) {
        const table = record.source_url + "table_i/";
        assert.ok(block.links?.some(({ url }) => url === table), "Missing Sport Media Table I");
        return tableForReview(block, 1, table,
          "RTA 236 is a Table I elective only for Fall 2026 and later. RTA 311, RTA 314 and RTA 803 each carry a course count of two.");
      }
      if (/^OPEN ELECTIVE\s*: Two Open Electives/.test(block.text)) return { ...block, selection_count: 2 };
      if (/^OPEN ELECTIVE\s*: One Open Electives/.test(block.text)) return { ...block, text: "OPEN ELECTIVE: One Open Elective" };
      return block;
    }),
  });
  const reviewed = original.map((item, index) => ({ ...item, semesters: item.semesters.map((term) => reviewTerm(term, index < 3)) }));
  const old = reviewed.slice(0, 3);
  const incoming = reviewed.slice(3);
  const fullTime = "Full-time regular";
  const archived = [2025, 2024, 2023, 2022].map((year) => {
    const key = `sport-media-${year}`;
    const cohort = `Fall ${year}`;
    const firstCurrentYear = 2027 - year;
    const archivedYears = Array.from({ length: Math.min(4, firstCurrentYear - 1) }, (_, index) => `${key}-year-${index + 1}`);
    // The 2026 calendar carries the old Year 2 for the Fall 2025 cohort, and
    // names the Fall 2024–25 Year 3 and Fall 2023–25 Year 4 revisions.
    const additional = year === 2025 ? old : year === 2024 ? old.slice(1) : year === 2023 ? old.slice(2) : [];
    const sequences = archiveSequences(archive, archivedYears, key, cohort, compact, catalogueCodes);
    return { sequences, path: route(key, fullTime, cohort, [...sequences, ...additional].map(({ id }) => id)) };
  });
  return { sequences: [...old, ...incoming, ...archived.flatMap(({ sequences }) => sequences)], routes: [
    route(incoming[0].path_key, fullTime, "Fall 2026 and after", incoming.map(({ id }) => id)),
    ...archived.map(({ path }) => path),
  ] };
}

function reviewPlanning(record, original, compact, archive, catalogueCodes) {
  const coOp = original.slice(4, 8);
  const programURL = record.source_url;
  const current = original.map((item, index) => {
    if (index !== 8 && index !== 10 && index !== 11) return item;
    return { ...item, semesters: item.semesters.map((term) => ({
      ...term,
      curriculum_notes: term.number === 1
        ? [...(term.curriculum_notes ?? []), "Complete CVUP 100 Foundations for Planning before the first Fall semester."]
        : term.curriculum_notes,
      blocks: term.blocks.map((block) => index !== 8 && /^CORE ELECTIVE: (One|Two) courses? from Table III/.test(block.text)
        ? tableForReview(block, block.text.includes("Two courses") ? 2 : 1, programURL + "table_iii/",
          "PLE 806 is unavailable to Degree Completion students (UP003).")
        : block),
    })) };
  });
  const archived = archiveSequences(archive, [
    "planning-regular-2023-first", "planning-regular-2023-second", "planning-regular-2023-third",
    "planning-regular-2024-first", "planning-regular-2024-second", "planning-regular-2025-first",
    "planning-postbac-2025-first", "planning-degree-2025-first",
  ], "planning-archive", "Archived curriculum", compact, catalogueCodes);
  const regular = "Full-time regular";
  const postBac = "Two-year post-baccalaureate";
  const degree = "Two-year degree completion";
  const ids = current.map(({ id }) => id);
  const [first2023, second2023, third2023, first2024, second2024, first2025, post2025, degree2025] = archived.map(({ id }) => id);
  return { sequences: [...current, ...archived], routes: [
    route("full-time-four-year-program", regular, "Fall 2026 and after", ids.slice(0, 4)),
    route("regular-fall-2025", regular, "Fall 2025", [first2025, ids[1], ids[2], ids[3]]),
    route("regular-fall-2024", regular, "Fall 2024", [first2024, second2024, ids[2], ids[3]]),
    route("regular-fall-2023", regular, "Fall 2023", [first2023, second2023, third2023, ids[3]]),
    route(coOp[0].path_key, "Full-time co-op", "Fall 2026 and after", ids.slice(4, 8)),
    route("post-baccalaureate-fall-2026-after", postBac, "Fall 2026 and after", ids.slice(8, 10), 4),
    route("post-baccalaureate-fall-2025", postBac, "Fall 2025", [post2025, ids[9]], 4),
    route("degree-completion-fall-2026-after", degree, "Fall 2026 and after", ids.slice(10, 12), 4),
    route("degree-completion-fall-2025", degree, "Fall 2025", [degree2025, ids[11]], 4),
  ] };
}

function reviewPhilosophy(record, original, compact, archive, catalogueCodes) {
  const coOp = periods(section(record, "Full-Time, Five-Year Co-op Program"));
  const second = coOp.find(({ heading }) => heading === "3rd & 4th Semester");
  const final = coOp.find(({ heading, blocks }) =>
    heading === "7th & 8th Semester" && blocks[0]?.text.startsWith("Revised curriculum begins"));
  const scheduleIndex = final?.blocks.findIndex(({ text }) => text.startsWith("The sequencing of academic and work terms"));
  assert.ok(second && scheduleIndex > 0, "Missing Philosophy co-op terms or schedule boundary");
  const archiveKeys = Object.keys(archive).filter((key) => key.startsWith("philosophy-legacy-"));
  const archived = archiveSequences(archive, archiveKeys, "philosophy-legacy", "Archived Philosophy", (block) => ({
    ...compact(block), links: (block.links ?? []).filter(({ url }) => /\/philosophy\/table_i{1,2}\/$|\/(?:open-electives|open-elective-table)\/$/.test(url)),
  }), catalogueCodes);
  const oldFinal = archived.find(({ id }) => id === "philosophy-legacy-coop-final-year-1");
  assert.ok(oldFinal && !oldFinal.semesters.length, "Missing legacy Philosophy co-op final year");

  const reviewBlocks = (blocks, source, { prePlacement = false, legacy = false } = {}) => blocks.flatMap((block) => {
    const text = block.text.trim();
    if (/^\*\s*Students in the Co-op Program should take SSH ?104/.test(text)) return [];
    if (/^\*\s*Students will complete both PHL 600 and PHL 601/.test(text)) return [curriculumNote(block)];
    if (/^OPEN ELECTIVES?\s*:\s*Two Open Electives/.test(text)) return [{ ...block, selection_count: 2 }];
    const tableI = source + "table_i/";
    if (/^REQUIRED GROUP 2:\s*Four courses from Table I\b/.test(text)) {
      assert.ok(block.links?.some(({ url }) => url === tableI), "Missing Philosophy Table I");
      return [tableForReview(block, 4, tableI, "Table I requires at least two Humanities and two Social Sciences courses, with at most two from one subject area. PHL courses cannot count here.")];
    }
    if (/^CORE ELECTIVES?\/OPEN ELECTIVE\s*:.*Table I.*Open Elective/.test(text)) {
      assert.ok(block.links?.some(({ url }) => url === tableI), "Missing Philosophy Table I");
      if (prePlacement) return [];
      const open = new URL(source.includes("/2022-2023/") ? "../../../open-elective-table/" : "../../../open-electives/", source).href;
      return [{ ...block, reviewed_table_selection: { minimum: 1, source_url: tableI, additional_sources: [open],
        condition: "The published regular requirement allows one course from Table I or one Open Elective. Confirm which rule applies to your choice." } }];
    }
    const count = text.match(/^CORE ELECTIVES?\s*:\s*(Three|Four|Five|Six) courses from Table II\b/)?.[1];
    if (count) {
      const table = source + "table_ii/";
      assert.ok(block.links?.some(({ url }) => url === table), "Missing Philosophy Table II");
      const total = legacy ? "thirteen courses, including at least six from the advanced group" : "twelve courses, including at least eight from the advanced group";
      return [tableForReview(block, { Three: 3, Four: 4, Five: 5, Six: 6 }[count], table,
        `Table II requires ${total}. Courses used for another degree requirement cannot count again. Check the cohort exclusions in the linked table.`)];
    }
    return [block];
  });
  const graduation = "Co-op requires at least three successfully completed, approved work terms.";
  const rebuild = (item, period) => ({ ...item, ...sequence(item.id, item.path_key, item.path_label, period, compact), context: item.context });
  return { sequences: [...original, ...archived.filter((item) => item !== oldFinal)].map((entry) => {
    let item = entry;
    if (item.id === "philosophy-6") item = rebuild(item, second);
    if (item.id === "philosophy-8") item = { ...item, source_url: oldFinal.source_url, qualifiers: oldFinal.qualifiers, period_blocks: oldFinal.period_blocks };
    if (item.id === "philosophy-9") item = rebuild(item, { ...final, blocks: final.blocks.slice(0, scheduleIndex) });
    const source = item.source_url ?? record.source_url;
    const legacy = Boolean(item.source_url);
    const prePlacement = item.id === "philosophy-6";
    const period_blocks = reviewBlocks(item.period_blocks, source, { legacy });
    const semesters = item.semesters.map((term) => {
      const blocks = reviewBlocks(term.blocks, source, { prePlacement, legacy });
      if (term.number !== 3) return { ...term, blocks, academic_year: 3,
        curriculum_notes: ["Winter, after WKT 250 in Fall. WKT 350 follows in Spring/Summer."] };
      const optionStart = blocks.findIndex(({ text }) => /^CORE ELECTIVE:\s*One course from the following/.test(text));
      assert.ok(optionStart > 0, "Missing the separate Philosophy ethics or politics choice");
      blocks.splice(optionStart, 0, compact({ kind: "list_item", text: "SSH 104 Co-op Program Preparation" }));
      return { ...term, blocks, academic_year: 2,
        curriculum_notes: ["Fall. SSH 104 fulfils the published Table I / Open Elective slot and must be completed before WKT 150 in Winter."],
        archive_notes: [
          { label: "Official Philosophy Table I", url: source + "table_i/" },
          { label: "Official Open Elective rules", url: new URL("../../../open-electives/", source).href },
        ],
      };
    });
    if (prePlacement) assert.deepEqual(semesters.map(({ number }) => number), [3, 4]);
    const year = ["philosophy-7", "philosophy-legacy-coop-third-year-1"].includes(item.id) ? 4
      : ["philosophy-8", "philosophy-9"].includes(item.id) ? 5 : null;
    return { ...item, period_blocks, semesters,
      qualifiers: [...item.qualifiers.filter((text) => !/^\*\s*Students in the Co-op Program should take SSH ?104/.test(text)), ...(year === 5 ? [graduation] : [])],
      ...(year ? { academic_years: [year] } : {}),
    };
  }) };
}

function reviewLanguageCoOp(record, original, compact, archive, catalogueCodes) {
  const tableI = record.source_url + "table_i/";
  const tableII = record.source_url + "table_ii/";
  const tableV = record.source_url + "table_v/";
  const openRules = new URL("../../../open-electives/", record.source_url).href;
  const schedules = {
    3: [2, "Fall. Work Term I (WKT 150) follows in Winter."],
    4: [3, "Winter, after Work Term II (WKT 250) in Fall. Work Term III (WKT 350) follows in Spring/Summer."],
    5: [4], 6: [4], 7: [5, "At least three approved work terms must be completed successfully."], 8: [5],
  };
  const legacy = original.find((item) => item.term_numbers[0] === 3 && item.path_key.startsWith("full-time-five-year-co-op-program-for-students-admitted-fall-2025"));
  assert.ok(legacy, "Missing Language co-op curriculum");
  const firstYear = archiveSequences(archive, ["language-coop-2025-year-1"], legacy.path_key, legacy.path_label, compact, catalogueCodes);
  return { sequences: [...original.map((item) => {
    if (!item.path_key.startsWith("full-time-five-year-co-op-program")) return item;
    const older = item.path_key.includes("fall-2025");
    const last = item.term_numbers[0] === 7;
    if (last) assert.match(item.semesters[1].blocks.at(-1).text, /^Year 5$/);
    const semesters = item.semesters.slice(0, item.term_numbers.length);
    assert.deepEqual(semesters.map(({ number }) => number), item.term_numbers);
    return { ...item, period_blocks: [], semesters: semesters.map((term) => {
      const [year, schedule] = schedules[term.number] ?? [1];
      const notes = [...(term.curriculum_notes ?? []), ...(schedule ? [schedule] : [])];
      const blocks = [];
      for (const block of term.blocks) {
        if (/^The sequencing of academic and work terms/.test(block.text)) break;
        if (/^(?:Last offered|Revised curriculum begins)/.test(block.text)) { notes.push(block.text); continue; }
        if (/^\*Students in the Co-op Program should take SSH 104/.test(block.text)) {
          continue;
        }
        if (/^CORE ELECTIVE\/OPEN ELECTIVE.*Table I.*Open Elective/.test(block.text)) {
          assert.ok(block.links?.some(({ url }) => url === tableI));
          blocks.push({ ...block,
            reviewed_table_selection: { minimum: 1, source_url: tableI, additional_sources: [openRules], condition: "Take SSH 104 (Co-op Program Preparation) to fulfil this requirement." } });
          continue;
        }
        if (older && /^CORE ELECTIVE\s*:\s*One of the following, based on the student's target language:/.test(block.text)) {
          blocks.push(tableForReview(block, 1, tableII, "Choose FRE 900 for French, SPN 900 for Spanish, or one course from the applicable Table II stream. Confirm your target language with TMU."));
          continue;
        }
        if (older && term.number === 7 && /^(?:FRE 900 |SPN 900 |or one course from Table II$)/.test(block.text)) continue;
        if (older && /^CORE ELECTIVE\s*:\s*(One|Two) courses? from Table (II|V)\b/.test(block.text)) {
          const table = block.text.includes("Table V") ? tableV : tableII;
          assert.ok(block.links?.some(({ url }) => url === table));
          const condition = table === tableV
            ? "Table V requires six courses, with zero to four from Group 1 and two to six from the declared stream in Group 2, or an approved concentration. LIR 204 requires departmental consent."
            : "Table II requires at least eight courses from the declared French or Spanish stream.";
          blocks.push(tableForReview(block, /^CORE ELECTIVE\s*:\s*Two/.test(block.text) ? 2 : 1, table, condition));
          continue;
        }
        blocks.push(block);
      }
      return { ...term, blocks, academic_year: year, curriculum_notes: notes };
    }) };
  }), ...firstYear] };
}

function reviewNewMedia(record, original, compact, archive, catalogueCodes) {
  const codeAliases = new Map(newMediaConversion.blocks.flatMap((block, index, blocks) => {
    const replacement = blocks[index + 1]?.text;
    return /^RTA (?:\d{3}|\d{2}A\/B)$/.test(block.text) && /^NMA (?:\d{3}|\d{2}A\/B)$/.test(replacement)
      ? [[block.text, replacement]] : [];
  }));
  const archiveCompact = (block) => {
    const code = block.kind === "list_item" && block.text.match(/^RTA (?:\d{3}|\d{2}A\/B)\b/)?.[0];
    const replacement = codeAliases.get(code);
    return compact(replacement && catalogueCodes.has(replacement)
      ? { ...block, text: replacement + block.text.slice(code.length) } : block);
  };
  const archiveKeys = Object.keys(archive).filter((key) => key.startsWith("new-media-archive-"));
  const archived = archiveSequences(archive, archiveKeys, "archived-new-media", "Archived New Media", archiveCompact, catalogueCodes);
  return { sequences: [...original, ...archived].map((item) => {
    if (item.path_key.endsWith("--fall-2026-after")) return item;
    const table = (item.source_url ?? record.source_url) + "table_i/";
    return { ...item, semesters: item.semesters.map((term) => {
      const blocks = term.blocks.flatMap((block) => {
        if (/^\*\s*(?:RTA|NMA) 82A\/B\b/.test(block.text)) return [];
        if (term.number === 8 && /^NMA 82A\/B\b/.test(block.text)) {
          return [curriculumNote({ ...block, text: "Continue NMA 82A/B, the two-term thesis begun in Semester 7. The project has a GPA weight of 3.00 and a total course count of 2.00." })];
        }
        if (/^OPEN ELECTIVE\s*:\s*Two Open Electives/.test(block.text)) return [{ ...block, selection_count: 2 }];
        if (/^CORE ELECTIVE\s*:\s*(One|Two) courses? from Table I\b/.test(block.text)) {
          assert.ok(block.links?.some(({ url }) => url === table) || block.archived_selection?.source_url === table);
          return [tableForReview(block, /:\s*Two/.test(block.text) ? 2 : 1, table,
            "Legacy Table I requires six courses, including at least four from New Media/Fine Art. Check the cohort restrictions, permitted equivalents and weighted course counts in the linked table.")];
        }
        return [block];
      });
      return { ...term, blocks };
    }) };
  }) };
}

function reviewDoubleMajor(record, original, compact) {
  const table = record.source_url + "table_ii/";
  const archivedSource = record.source_url.replace("2026-2027", "2025-2026");
  const archivedTable = archivedSource + "table_ii/";
  const subgroup = (block, url) => {
    const group = block.text.match(/Table II \((Criminology|Politics and Governance)\)/)?.[1];
    if (!group) return block;
    const count = /Four courses/i.test(block.text) ? 4 : /Three courses/i.test(block.text) ? 3 : 1;
    return tableForReview(block, count, url, `Use the ${group} section of this double-major table. Confirm program-wide counts and exclusions with TMU.`);
  };
  const pairOptions = (url) => [
    compact({ kind: "text", text: "REQUIRED GROUP 1: Complete one of the two paired options" }),
    compact({ kind: "text", text: "Option 1: CRM 204 + Politics and Governance Table II" }),
    compact({ kind: "list_item", text: "CRM 204" }),
    subgroup({ ...compact({ kind: "text", text: "One course from Table II (Politics and Governance)" }), links: [{ text: "Table II", url }] }, url),
    compact({ kind: "text", text: "Option 2: POG 230 + Criminology Table II" }),
    compact({ kind: "list_item", text: "POG 230" }),
    subgroup({ ...compact({ kind: "text", text: "One course from Table II (Criminology)" }), links: [{ text: "Table II", url }] }, url),
  ];
  const current = original.map((item) => {
    const blocks = item.period_blocks;
    if (item.term_numbers[0] === 3) {
      const first = blocks.findIndex(({ text }) => /Students must complete one of the following pairs/.test(text));
      const next = blocks.findIndex(({ text }) => /^REQUIRED GROUP 2:/.test(text));
      assert.deepEqual(blocks.slice(first + 1, next).map(({ text }) => text.split(" ").slice(0, 2).join(" ")), ["CRM 204", "And one", "OR", "POG 230", "And one"]);
      assert.match(blocks[first + 2].text, /Table II \(Politics and Governance\)/);
      assert.match(blocks[first + 5].text, /Table II \(Criminology\)/);
      return { ...item, period_blocks: [
        ...blocks.slice(0, first).flatMap((block) => /^SSH 301 .* OR POG 231 /.test(block.text)
          ? ["REQUIRED GROUP: One course from the following:", "SSH 301", "POG 231"].map((text) => compact({ kind: "text", text })) : [block]),
        ...blocks.slice(first, next),
        ...blocks.slice(next).map((block) => block.text.startsWith("LIBERAL STUDIES: :")
          ? { ...block, text: "LIBERAL STUDIES: Two courses from Table A - Lower Level Liberal Studies.", selection_count: 2 }
          : subgroup(block, table)),
      ] };
    }
    return { ...item, period_blocks: blocks.map((block) => subgroup(block, table)) };
  });
  const legacyId = "double-major-legacy-second-year";
  const legacy = sequence(legacyId, legacyId, "Double major, Fall 2024", {
    heading: "3rd & 4th Semester",
    blocks: [
      { kind: "text", text: "Last offered 2025-2026 to students admitted Fall 2024." },
      ...["REQUIRED:", "CRM 400", "SSH 301"].map((text) => ({ kind: "text", text })),
    ],
  }, compact);
  const archivedChoice = (text, minimum, source_url) => ({
    ...compact({ kind: "text", text }), archived_selection: { minimum, source_url, reference_only: true },
  });
  legacy.source_url = archivedSource;
  legacy.period_blocks.push(...pairOptions(archivedTable),
    ...["REQUIRED GROUP 2: Two courses from the following", "POG 210", "POG 214", "POG 225", "POG 235", "POG 240"].map((text) => compact({ kind: "text", text })),
    tableForReview(compact({ kind: "text", text: "One course from archived Table II (Criminology)" }), 1, archivedTable, "Use the Criminology section."),
    archivedChoice("Two courses from archived Lower Level Liberal Studies Table A", 2, "https://www.torontomu.ca/calendar/2025-2026/liberal-studies/table_a/"),
    {
      ...compact({ kind: "text", text: "One course from archived Table I or one archived Open Elective" }),
      reviewed_table_selection: { minimum: 1, source_url: archivedSource, condition: "Use the archived Humanities Table I or the 2025–2026 Open Electives rules linked by TMU." },
    });
  return { sequences: [...current, legacy] };
}

function reviewCriminology(original, compact) {
  const workNotes = {
    3: "Year 2 Fall. WKT 150 follows in Year 2 Winter. The calendar requires SSH 104 before the first placement and recommends using the Semester 3 Table I choice for it.",
    4: "Year 3 Winter, after WKT 250 in Fall. WKT 350 follows in Spring/Summer. At least three work terms must be completed successfully.",
  };
  return { sequences: original.map((item) => {
    const first = item.term_numbers[0];
    if (!item.path_key.startsWith("full-time-five-year-co-op-program") || first > 4) return item;
    const starts = item.period_blocks.flatMap(({ text }, index) =>
      /^(?:1st|2nd|3rd|4th) Semester (?:REQUIRED:|First offered )/.test(text) ? [index] : []);
    assert.equal(starts.length, 2, `${item.id}: expected two official semester entries`);
    const semesters = starts.map((start, index) => {
      const number = first + index;
      const heading = item.period_blocks[start].text;
      const blocks = item.period_blocks.slice(start + 1, starts[index + 1]);
      if (heading.endsWith("REQUIRED:")) blocks.unshift(compact({ kind: "text", text: "REQUIRED:" }));
      return {
        number, academic_year: number === 4 ? 3 : Math.ceil(number / 2),
        curriculum_notes: workNotes[number] ? [heading.replace(/^\d(?:rd|th) Semester /, "").replace(/ REQUIRED:$/, ""), workNotes[number]] : [],
        blocks: blocks.map((block) => /^\*Students in the Co-op/.test(block.text) ? curriculumNote(block) : block),
      };
    });
    return { ...item, qualifiers: [], semesters, display_mode: "semester" };
  }).map((item) => {
    if (!item.path_key.startsWith("full-time-five-year-co-op-program") || item.term_numbers[0] < 5) return item;
    const year = item.term_numbers[0] === 5 ? 4 : 5;
    return { ...item, qualifiers: [...item.qualifiers, `Year ${year} academic terms.`], academic_years: [year] };
  }) };
}

function reviewEconomics(record, original) {
  return { sequences: original.map((item) => {
    const coOp = item.path_key.startsWith("full-time-five-year-co-op-program");
    const first = item.term_numbers[0];
    const legacy = item.path_key.includes("fall-2024-and-before");
    const period_blocks = item.period_blocks.map((block) => {
      if (/^REQUIRED GROUP 1:\s*Four courses from Table I/.test(block.text)) {
        return tableForReview(block, 4, record.source_url + "table_i/", "Table I has subject-area limits, a Humanities minimum and named subject options.");
      }
      if (legacy && /^CORE ELECTIVE:\s*Three courses from Table II/.test(block.text)) {
        return tableForReview(block, 3, record.source_url + "table_ii/", "Fall 2024 and earlier cannot use ECN 220, ECN 606 or ECN 707 for this requirement.");
      }
      return block;
    });
    const semesters = item.semesters.map((term) => {
      if (coOp && first === 5 && term.number === 5) {
        return { ...term, curriculum_notes: ["Complete SSH 104 before the first placement. TMU recommends using the Semester 5 Table I choice for it."] };
      }
      if (coOp && first === 5 && term.number === 6) {
        return { ...term, curriculum_notes: ["WKT 150 follows in Year 3 Spring/Summer."] };
      }
      if (coOp && first === 7) {
        return { ...term, academic_year: term.number === 7 ? 4 : 5, curriculum_notes: term.number === 7
          ? ["Year 4 Fall. WKT 250 follows in Winter and WKT 350 in Spring/Summer. At least three work terms must be completed successfully."]
          : ["Semester 8 follows the three work terms. TMU lists Fall 2029 or Winter 2030 as the first offering. The published schedule shows optional WKT 450 in Year 5 Fall and Semester 8 in Winter."] };
      }
      if (legacy && first === 5) {
        const start = term.blocks.findIndex(({ text }) => /^REQUIRED GROUP 1:/.test(text));
        const expected = term.blocks.slice(start + 1, start + 4).map(({ text }) => text.split(" ").slice(0, 2).join(" "));
        assert.deepEqual(expected, ["ECN 900", "OR", "WKT 77A/B"]);
        const placement = curriculumNote({
          kind: "text", text: "Placement requirement. Choose ECN 900 or WKT 77A/B, graded pass/fail. Enrol in the option during your placement term.",
        });
        return { ...term, blocks: [...term.blocks.slice(0, start), placement,
          ...term.blocks.slice(start + 4).filter(({ text }) => !/^[*†](?:Students will normally enrol|This course is graded)/.test(text))] };
      }
      return term;
    });
    return { ...item, period_blocks, semesters };
  }) };
}

function extractInterior(record, original, compact, archive, catalogueCodes) {
  const historical = original.find(({ path_key }) =>
    path_key === "full-time-four-year-bid-program-for-students-admitted-fall-2023-and-earlier--fall-2023-before");
  assert.ok(historical, "Missing the historical Interior Design BID route");
  assert.equal(historical.term_numbers.join(","), "7,8");
  const sequences = [historical];
  const routes = [];
  for (const [key, track, title] of [
    ["bfa", "BFA", "Full-Time, Four-Year BFA Program (for students admitted Fall 2024 and after)"],
    ["bfa-co-op", "BFA Co-op", "Full-Time, Five-Year BFA Co-op Program (for students admitted Fall 2024 and after)"],
  ]) {
    const [intro, second, year3Early, year3Revised, final] = periods(section(record, title));
    assert.deepEqual([intro, second, year3Early, year3Revised, final].map(({ heading }) => heading),
      ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
    assert.match(year3Early.blocks[0].text, /last offered .*Fall 2024/);
    assert.match(year3Revised.blocks[0].text, /Fall 2025 and after/);
    const [first, year2, early, revised, year4] = [intro, second, year3Early, year3Revised, final]
      .map((period, index) => sequence(`${key}-period-${index + 1}`, key, track, period, compact));
    if (key === "bfa-co-op") first.qualifiers.push("The published co-op sequence lists WKT 170, WKT 270, WKT 370 and WKT 470. Successful completion of at least three work terms is required for the co-op designation. See the official program source for the work-term schedule.");
    sequences.push(first, year2, early, revised, year4);
    routes.push(route(`${key}-fall-2025-after`, track, "Fall 2025 and after", [first.id, year2.id, revised.id, year4.id]));
    routes.push(route(`${key}-fall-2024`, track, "Fall 2024", [first.id, year2.id, early.id, year4.id]));
  }
  const bid = archiveSequences(archive, [1, 2, 3].map((year) => `bid-fall-2023-year-${year}`), "bid-fall-2023", "BID, Fall 2023", compact, catalogueCodes);
  sequences.push(...bid);
  routes.push(route("bid-fall-2023", "BID", "Fall 2023", [...bid.map(({ id }) => id), historical.id]));
  routes.push(route("bid-teach-out", "BID", "Fall 2022 and earlier", [historical.id]));
  return { sequences, routes };
}

function extractMidwifery(record, compact, archive, catalogueCodes) {
  const sequences = [];
  const routes = [];
  for (const [key, track, cohort, title, lastTerm] of [
    ["full-time-fall-2023-after", "Full-time, four-year", "Fall 2023 and after", "Full-Time, Four-Year Program (for students admitted Fall 2023 and after)", 9],
    ["part-time-first-year", "Part-time, first-year entry", null, "Part-Time, First-Year Entry Program", 9],
    ["post-baccalaureate-fall-2024-after", "Post-Baccalaureate for Health Professionals", "Fall 2024 and after", "Full-Time, Post-Baccalaureate Program for Health Professionals (for students admitted Fall 2024 and after)", 6],
    ["full-time-fall-2022-before", "Full-time, four-year", "Fall 2021 and earlier", "Full-Time, Four-Year Program (for students admitted Fall 2022 and before)", 9],
  ]) {
    const terms = periods(section(record, title)).map((period, index) =>
      sequence(`${key}-period-${index + 1}`, key, track, period, compact));
    sequences.push(...terms);
    routes.push(route(key, track, cohort, terms.map(({ id }) => id), lastTerm));
  }
  const archived = archiveSequences(archive, [1, 2, 3, 4].map((year) => `midwifery-fall-2022-year-${year}`), "midwifery-fall-2022", "Full-time, Fall 2022", compact, catalogueCodes);
  sequences.push(...archived);
  routes.splice(routes.length - 1, 0, route("full-time-fall-2022", "Full-time, four-year", "Fall 2022", archived.map(({ id }) => id), 9));
  return { sequences, routes };
}

function extractAccounting(record, original, compact) {
  const title = "Accounting and Finance - First Two Years Common";
  const [, common, accountingCoop] = periods(section(record, title));
  assert.equal(common.blocks[0].text, "Common for Accounting and Finance");
  assert.equal(accountingCoop.blocks[0].text, "For Accounting Majors in Co-op.");
  const upperYearsHeading = accountingCoop.blocks.findIndex(({ kind, text }) => kind === "heading" && text === "Accounting Major");
  assert.ok(upperYearsHeading > 0);
  const reviewed = ["Accounting", "Finance"].map((major) => {
    const choice = common.blocks.findIndex(({ text }) => text === "REQUIRED GROUP 1: Select one course:");
    assert.match(common.blocks[choice + 1].text, /^AFA 300\b/);
    assert.match(common.blocks[choice + 2].text, /^AFA 350\b/);
    const blocks = common.blocks.slice(2).filter((block) => block !== common.blocks[choice] && block !== common.blocks[choice + (major === "Finance" ? 1 : 2)])
      .map((block) => block.text.startsWith("ONE ELECTIVE: ")
        ? { ...block, text: block.text.replace("ONE ELECTIVE:", "OPEN ELECTIVE:") } : block);
    return sequence(`${major.toLowerCase()}-year-2`, major.toLowerCase(), `${major} Major`, { ...common, blocks }, compact);
  });
  reviewed.push(sequence("accounting-co-op-year-2", "accounting-co-op", "Accounting Major Co-op", {
    ...accountingCoop, blocks: accountingCoop.blocks.slice(1, upperYearsHeading),
  }, compact));
  const first = original.find(({ path_key, period }) => path_key === "accounting-and-finance-first-two-years-common" && period === "1st & 2nd Semester");
  assert.ok(first, "Missing the common Accounting and Finance first year");
  const upperYears = original.filter(({ path_key }) => /^(?:accounting|finance)-major--/.test(path_key));
  const routes = [...Map.groupBy(upperYears, (item) => item.path_key)].map(([key, terms]) => {
    const major = key.startsWith("finance-major--") ? "Finance" : "Accounting";
    const coop = key.endsWith("co-op-program");
    const year2 = major === "Finance" ? reviewed[1] : coop ? reviewed[2] : reviewed[0];
    return route(key, `${major} Major${coop ? " Co-op" : ""}`, null, [first.id, year2.id, ...terms.map(({ id }) => id)]);
  });
  assert.equal(routes.length, 4);
  return { sequences: [first, ...reviewed, ...upperYears], routes };
}

function extractPolitics(record, original, compact) {
  const title = "Full-Time, Five-Year Co-op Program";
  const [first, year2, year3, year4] = periods(section(record, title));
  const fourthStarts = year2.blocks.map(({ text }, index) => text === "4th Semester" ? index : -1).filter((index) => index >= 0);
  assert.equal(fourthStarts.length, 2);
  const [early, revised] = fourthStarts;
  assert.equal(year2.blocks[early + 1].text, "Last offered Winter 2027 to students admitted Fall 2024.");
  assert.equal(year2.blocks[revised + 1].text, "Revised curriculum begins Winter 2028 for students admitted Fall 2025 and after.");
  const scheduleIndex = year4.blocks.findIndex(({ text }) => text === "Fall");
  assert.ok(scheduleIndex >= 0);
  const earlyYear2 = { ...year2, blocks: year2.blocks.slice(0, revised) };
  const revisedYear2 = { ...year2, blocks: [...year2.blocks.slice(0, early), ...year2.blocks.slice(revised)] };
  for (const period of [earlyYear2, revisedYear2]) {
    const condition = period.blocks.findIndex(({ text }) => text === "* Co-op Program students must complete SSH 104 from Table I to fulfil this requirement.");
    assert.match(period.blocks[condition - 1].text, /^CORE ELECTIVE\/OPEN ELECTIVE:/);
    period.blocks.splice(condition - 1, 1, { kind: "list_item", text: "SSH 104" });
  }
  const coOp = [first, earlyYear2, revisedYear2, year3, { ...year4, blocks: year4.blocks.slice(0, scheduleIndex) }]
    .map((period, index) => sequence(`politics-co-op-period-${index + 1}`, "politics-co-op", "Co-op", period, compact));
  const regular = original.filter(({ path_key }) => path_key.startsWith("full-time-four-year-program"));
  return {
    sequences: [...regular, ...coOp],
    routes: [
      route("full-time-four-year-program--fall-2025-after", "Full-time, four-year", "Fall 2025 and after", regular.map(({ id }) => id)),
      ...[[2, "fall-2025-after", "Fall 2025 and after"], [1, "fall-2024", "Fall 2024"]].map(([index, key, cohort]) =>
        route(`politics-co-op-${key}`, "Co-op", cohort, [coOp[0].id, coOp[index].id, coOp[3].id, coOp[4].id])),
    ],
  };
}

export function extractReviewedCurriculum(id, record, original, compact, archive, catalogueCodes) {
  if (id === "psychology" || id === "sociology") return reviewArtsCoOp(record, original, compact, id === "psychology");
  if (id === "public-health") return reviewPublicHealth(record, original, compact);
  if (id === "sport-media") return reviewSportMedia(record, original, compact, archive, catalogueCodes);
  if (id === "urban-and-regional-planning") return reviewPlanning(record, original, compact, archive, catalogueCodes);
  switch (id) {
    case "politics-and-governance-and-sociology-double-major": return reviewPoliticsSociology(record, original, compact, archive);
    case "professional-communication": return reviewProfessionalCommunication(record, original, compact);
    case "philosophy": return reviewPhilosophy(record, original, compact, archive, catalogueCodes);
    case "language-and-intercultural-relations": return reviewLanguageCoOp(record, original, compact, archive, catalogueCodes);
    case "new-media": return reviewNewMedia(record, original, compact, archive, catalogueCodes);
    case "hospitality-and-tourism-management": return reviewHospitality(record, original, compact);
    case "image-arts": return reviewPhotography(record, original, compact);
    case "english":
    case "history": return { sequences: original.map((item) => artsCoOpSchedule(item, id === "history")) };
    case "geographic-analysis": return repairGeographicCoOp(record, original, compact);
    case "history-and-politics-and-governance-double-major": return reviewHistoryPolitics(record, original, compact);
    case "creative-industries":
      return { sequences: original.map((item) => {
        const reviewModules = (block) => {
          if (/^\*Not available if taken as a Core Elective Table I course/.test(block.text)) {
            return curriculumNote({ ...block, text: "CSE 310 is unavailable for Required Group 1 if already taken as a Table I Core Elective." });
          }
          if (!/^CORE ELECTIVE:\s*\w+ courses? from Table II \(Creative-Content Modules\)/.test(block.text)) return block;
          const legacy = item.term_numbers[0] >= 5 && item.path_key.includes("fall-2023-to-fall-2024");
          const condition = legacy ? "Use the Fall 2023–2024 section and complete two intact five-course modules."
            : "Use the Fall 2025-and-after section and complete two intact five-course modules. The Interior Design module is excluded.";
          const minimum = /Four courses/.test(block.text) ? 4 : /Three courses/.test(block.text) ? 3 : 1;
          return tableForReview(block, minimum, record.source_url + "table_ii/", condition);
        };
        return { ...item, period_blocks: item.period_blocks.map(reviewModules),
          semesters: item.semesters.map((term) => ({ ...term, blocks: term.blocks.map(reviewModules) })) };
      }) };
    case "criminology-and-politics-and-governance-double-major": return reviewDoubleMajor(record, original, compact);
    case "criminology": return reviewCriminology(original, compact);
    case "economics-and-finance": return reviewEconomics(record, original);
    case "chemical-engineering-co-operative-program": {
      const notes = {
        5: ["Fall."],
        6: ["Winter. WKT 500 follows in Spring/Summer. Year 4 work terms are WKT 501 (Fall), WKT 601 (Winter) and WKT 602 (Spring/Summer). Work terms are graded pass/fail. At least three must be completed successfully."],
        7: ["Fall, after the work-term sequence."],
        8: ["Winter."],
      };
      return { sequences: original.map((item) => ({
        ...item, semesters: item.semesters.map((term) => notes[term.number]
          ? { ...term, academic_year: term.number < 7 ? 3 : 5, curriculum_notes: [...(term.curriculum_notes ?? []), ...notes[term.number]] } : term),
      })) };
    }
    case "computer-engineering":
      return { sequences: original.map((item) => {
        if (item.term_numbers[0] !== 7) return item;
        const teachout = item.path_key.endsWith("--fall-2022-before");
        const software = item.path_key.startsWith("software-engineering-option-");
        const tables = software ? ["III", "IV"] : ["I", "II"];
        const counts = software ? [2, teachout ? 2 : 4] : [teachout ? 2 : 4, 4];
        const conditions = software
          ? (teachout ? ["Include COE 718 or COE 758, or both.", "Choose one from each official group."] : ["", ""])
          : (teachout ? ["Include COE 718 or ELE 734, or both.", "Choose 2–3 from Group 1 and 1–2 from Group 2."] : ["Include COE 718 or COE 768, or both.", ""]);
        return { ...item, semesters: item.semesters.map((term, index) => {
          const table = tables[index];
          const tableUrl = record.source_url + `table_${table.toLowerCase()}/`;
          let matched = false;
          const blocks = term.blocks.map((block) => {
            if (/^\* COE 70A\/B is a two-term course/.test(block.text)) {
              return { ...block, kind: "curriculum_note", course_codes: [] };
            }
            if (!/^CORE ELECTIVE\s*:/.test(block.text)) return block;
            assert.ok(block.links?.some(({ url }) => url === tableUrl), `${item.id}: expected exact Table ${table}`);
            matched = true;
            return { ...block, reviewed_table_selection: { minimum: counts[index], source_url: tableUrl, condition: conditions[index] } };
          });
          assert.ok(matched, `${item.id}: missing Semester ${term.number} core elective`);
          return { ...term, blocks };
        }) };
      }) };
    case "child-and-youth-care": {
      const path = "part-time-two-year-degree-completion-program-for-students-admitted-fall-2028-and-after";
      const first = original.find((item) => item.path_key === path + "--fall-2028-after" && item.term_numbers[0] === 1);
      const final = original.find((item) => item.path_key === path && item.term_numbers[0] === 3);
      assert.ok(first && final, "Missing the published part-time Child and Youth Care degree-completion terms");
      const repair = (item) => ({
        ...item,
        path_key: first.path_key,
        path_label: "Part-time, two-year degree completion · Fall 2028 and after",
        semesters: item.semesters.map((term) => {
          const blocks = term.blocks.map((block) => {
            if (/^\*Students wishing to take CYC 60A\/B /.test(block.text)) {
              return {
                ...block, kind: "curriculum_note", course_codes: [],
                text: "Students choosing CYC 60A/B Internship II must take CYC 608.",
              };
            }
            if (block.text === "OPEN ELECTIVE: Two Open Electives") return { ...block, selection_count: 2 };
            if (/^CORE ELECTIVE\s*:.*Table II/.test(block.text)) {
              const source_url = record.source_url + "table_ii/";
              assert.ok(block.links?.some(({ url }) => url === source_url), "Expected exact Child and Youth Care Table II");
              return { ...block, reviewed_table_selection: { minimum: term.number === 4 ? 3 : 1, source_url, condition: "Use the Fall 2026-and-after section of Table II." } };
            }
            return block;
          });
          return {
            ...term, blocks,
            ...(term.number === 1 ? { curriculum_notes: first.qualifiers } : {}),
          };
        }),
      });
      return { sequences: original.map((item) => item === first || item === final ? repair(item) : item) };
    }
    case "interior-design": return extractInterior(record, original, compact, archive, catalogueCodes);
    case "midwifery": return extractMidwifery(record, compact, archive, catalogueCodes);
    case "accounting-and-finance": return extractAccounting(record, original, compact);
    case "politics-and-governance": return extractPolitics(record, original, compact);
    case "business-technology-management": {
      const coOpFirst = original.find((item) => item.path_key === "full-time-five-year-co-op-program" && item.term_numbers[0] === 1);
      assert.ok(coOpFirst, "Missing BTM co-op first-year sequence");
      const sequences = original.map((item) => item === coOpFirst ? {
        ...item, qualifiers: [...item.qualifiers, "The map shows academic terms. Consult TMU’s co-op schedule for your cohort. Graduation with the co-op designation requires successful completion of at least three work terms."],
      } : item);
      return { sequences: [...sequences,
        ...archiveSequences(archive, ["btm-part-time-fall-2025"], "part-time-first-year-entry-program--fall-2025", "Part-time first-year entry, Fall 2025", compact, catalogueCodes),
        ...[2025, 2024].flatMap((year) => archiveSequences(archive, [`btm-degree-completion-fall-${year}`],
          `full-time-degree-completion--fall-${year}`, `Full-time degree completion, Fall ${year}`, compact, catalogueCodes)),
        ...Array.from({ length: 14 }, (_, index) => 2023 - index).flatMap((year) => archiveSequences(
          archive, [`btm-legacy-degree-${year}-year-1`, `btm-legacy-degree-${year}-year-2`],
          `full-time-degree-completion--fall-${year}`, `Full-time degree completion, Fall ${year}`, compact, catalogueCodes)),
      ] };
    }
    case "nursing-advanced-entry-program": {
      const period = periods(section(record, "Full-Time, Advanced Entry Program")).find(({ heading }) => heading === "5th Semester");
      assert.ok(period);
      const [first] = original;
      const incoming = sequence("nursing-advanced-entry-semester-5", first.path_key, first.path_label, period, compact);
      return { sequences: [...original, incoming] };
    }
    default: return null;
  }
}
