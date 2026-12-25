import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { auditRestrictionRecords } from "../../app/restriction-resolution.mjs";
import { auditPrerequisiteExpressions } from "../../app/prerequisite-resolution.mjs";
import { buildMinorStructuredRequirements, buildProgramStructuredRequirements, buildReviewedMediaSemesterEight, hydrateReviewedTree, isPassFailNote, stableRequirementId, summarizeStructuredDataset, validateStructuredDataset } from "./structured_requirement_generation.mjs";
import { buildStructuredUiReadinessReport, validateStructuredUiReadiness } from "./validate_structured_ui_readiness.mjs";
import { assembleCurriculumPaths, curriculumReview } from "./curriculum_path_assembly.mjs";
import { extractReviewedCurriculum } from "./reviewed_curriculum_sections.mjs";
import assert from "node:assert/strict";

const root = new URL("../../", import.meta.url);
const calendarRoot = new URL("../calendar-2026-2027/", import.meta.url);
const collectedPrograms = new URL("collected/programs/", calendarRoot);
const normalizedRoot = new URL("normalized/", calendarRoot);
const sharedRoot = new URL("collected/shared/", calendarRoot);
const output = new URL("public/data/course-atlas.json", root);

const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));
const catalogue = await readJson(new URL("public/data/electives.json", root));
const catalogueCodes = new Set(catalogue.courses.map((course) => course.code));
const archivedCurriculum = await readJson(new URL("research/archived-curriculum-evidence.json", root));
const linkedProseInventory = await readJson(new URL("research/phase-4b/ambiguous-linked-prose-inventory.json", root));
const minorCardinalityAudit = await readJson(new URL("research/phase-4b/minor-cardinality-audit.json", root));
const structuredFixtures = await readJson(new URL("research/phase-4b/structured-requirement-fixtures.json", root));
const reviewedStructuredRules = await readJson(new URL("research/phase-4c/reviewed-structured-rules.json", root));
const semesterMarker = /^(\d+)(?:st|nd|rd|th) Semester$/i;
const periodHeading = /^(?:\d+(?:st|nd|rd|th) & \d+(?:st|nd|rd|th) Semester|Level \d\b.*)$/i;
const courseCode = /\b[A-Z]{2,4} \d{3}\b|\b[A-Z]{3} \d{2}A\/B\b/g;

function liberalRestrictions(record) {
  const restrictions = [];
  let heading = "";
  for (const block of record.blocks ?? []) {
    if (block.kind === "heading") {
      heading = block.level === 2 ? block.text : "";
      continue;
    }
    if (heading && block.kind === "text" && /not available|cannot be used|not be used/i.test(block.text)) {
      restrictions.push({ program_label: heading, text: block.text });
    }
  }
  return restrictions;
}

function liberalTableCodes(record) {
  const codes = new Set();
  for (const block of record.blocks ?? []) {
    if (block.kind === "heading" && /Restrictions/i.test(block.text)) break;
    for (const code of block.text?.match(courseCode) ?? []) codes.add(code);
  }
  return [...codes];
}

function openElectiveRestrictions(record, programNames) {
  const restrictions = [];
  const blocks = record.blocks ?? [];
  for (const [index, block] of blocks.entries()) {
    if (block.text !== "Program" || blocks[index + 1]?.text !== "Exclusions") continue;
    for (let row = index + 2; blocks[row]?.kind === "text"; row += 2) {
      const officialHeading = blocks[row].text;
      assert.equal(blocks[row + 1]?.kind, "text", `Missing Open Elective exclusion for ${officialHeading}`);
      const text = blocks[row + 1].text;
      if (officialHeading === "Business Management - Health Services Management Major") {
        restrictions.push({ program_label: "Business Management", official_heading: officialHeading, path_key: "health-services-management-major", text });
      } else {
        assert.ok(programNames.includes(officialHeading), `Review the new Open Elective scope: ${officialHeading}`);
        restrictions.push({ program_label: officialHeading, text });
      }
    }
  }
  return restrictions;
}

function openElectivePolicy(record, computerScience, programNames) {
  const wording = record.blocks.map(({ text }) => text);
  assert.ok(wording.some((text) => text.includes("fulfilled using graded, degree level courses")));
  assert.ok(wording.includes("Lower Level Liberal Studies courses"));
  assert.ok(wording.includes("an Upper Level Liberal Studies course"));
  const directEntry = wording.find((text) => text.startsWith("Direct Entry students in "));
  assert.match(directEntry, /Business Management, Business Technology Management, Child and Youth Care, Early Childhood Studies and Social Work cannot use core required courses, including antirequisites, from Years 1 and 2/);
  const lastPeriod = computerScience.blocks.findIndex(({ text }) => text === "7th & 8th Semester");
  const end = computerScience.blocks.findIndex((block, index) => index > lastPeriod && block.level === 1);
  const finalRestriction = computerScience.blocks.slice(lastPeriod, end).find(({ text }) => /^\*\s*Course selection may not include CPS 513\b/.test(text));
  assert.ok(lastPeriod >= 0 && end > lastPeriod && finalRestriction, "Review the Computer Science final-year Open Elective note");
  const [slotRule] = auditRestrictionRecords([{ program_label: "Computer Science", program_id: "computer-science",
    path_key: "full-time-four-year-program-and-five-year-co-op-program", terms: [7, 8], text: finalRestriction.text }],
  programNames, catalogue.courses, computerScience.source_url);
  assert.equal(slotRule.clauses[0].status, "enforced");
  return { direct_entry_program_ids: ["business-management", "business-technology-management", "child-and-youth-care", "early-childhood-studies", "social-work"],
    slot_restrictions: [slotRule] };
}

function auditOpenElectiveRestrictions(record, programNames, courses) {
  return auditRestrictionRecords(openElectiveRestrictions(record, programNames), programNames, courses, record.source_url).map((rule) => {
    if (rule.program_label !== "Nutrition and Food") return rule;
    // The wording repeats the owning program, with no additional route or cohort condition.
    const [clause] = rule.clauses;
    assert.match(clause.text, /are not available to students in the Nutrition and Food program\.$/);
    return { ...rule, clauses: [{ ...clause, status: "enforced", categories: clause.categories.filter((category) => category !== "conditional") }] };
  });
}

function compactBlock(block, academicTableSources) {
  const links = (block.links ?? []).filter((link) => academicTableSources.has(link.url));
  return {
    kind: block.kind,
    text: block.text,
    course_codes: isPassFailNote(block.text) ? [] : [...new Set(block.text.match(courseCode) ?? [])],
    ...(links.length ? { links } : {}),
  };
}

function evidenceLinksByText(blocks = [], academicTableSources) {
  const linksByText = new Map();
  for (const block of blocks) {
    if (!block.text || !block.links?.length) continue;
    const links = linksByText.get(block.text) ?? [];
    for (const link of block.links) {
      if (academicTableSources.has(link.url) && !links.some((item) => item.text === link.text && item.url === link.url)) links.push(link);
    }
    linksByText.set(block.text, links);
  }
  return linksByText;
}

function compactText(text, linksByText = new Map()) {
  const links = linksByText.get(text) ?? [];
  return { kind: "text", text, course_codes: isPassFailNote(text) ? [] : [...new Set(text.match(courseCode) ?? [])], ...(links.length ? { links } : {}) };
}

function audienceFromQualifiers(qualifiers, context = []) {
  if (!qualifiers.length && !context.length) return { audience_key: "shared", audience_label: "" };
  const label = [...context, ...qualifiers].join(" - ");
  const contextKey = context.join(" ").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "general";
  const qualifierKey = qualifiers.join(" ").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  const lastOffered = qualifiers.join(" ").match(/last offered[\s\S]*?(?:s|t)udents? admitted Fall (\d{4})/i);
  const admitted = qualifiers.join(" ").match(/students? admitted Fall (\d{4})(?: and after| and before)?/i);
  const year = lastOffered?.[1] ?? admitted?.[1];
  const direction = lastOffered ? "before" : /and after|revised curriculum begins/i.test(qualifiers.join(" ")) ? "after" : /and before/i.test(qualifiers.join(" ")) ? "before" : "specific";
  return {
    audience_key: year ? `${contextKey}--fall-${year}-${direction}` : `qualified-${contextKey}${qualifierKey ? `--${qualifierKey}` : ""}`,
    audience_label: label,
    path_key: year ? `${contextKey}--fall-${year}-${direction}` : contextKey,
    path_label: year ? `${context.join(" - ") || "Program curriculum"} - Fall ${year} ${direction}` : context.join(" - ") || "Program curriculum",
  };
}

const reviewedOpenElectivePrograms = new Set(["Interior Design", "Media Production", "Nutrition and Food", "Professional Music", "Performance: Acting/Dance/Design and Production", "Business Technology Management", "Creative Industries", "Criminology", "Criminology and Politics and Governance Double Major", "Economics and Finance", "English", "Geographic Analysis", "History and Politics and Governance Double Major", "History"]);
const reviewedGradingNotePrograms = new Set(["Fashion", "Interior Design", "Medical Physics", "Performance: Acting/Dance/Design and Production"]);

function reviewedTermBlocks(content, programName, linksByText, reviewedMathCount = false) {
  return content.flatMap((text) => {
    const block = compactText(text, linksByText);
    if (programName === "Business Technology Management"
        && text === "CORE ELECTIVE: One course from Table I . OPEN ELECTIVE: Two Open Electives") {
      const [core, open] = text.split(/ (?=OPEN ELECTIVE:)/);
      return [{ ...block, text: core }, { ...compactText(open, linksByText), selection_count: 2 }];
    }
    const count = text.match(/^OPEN ELECTIVES?\s*:\s*(Two|Three|Four|Five) Open Electives\s*\.?$/i)?.[1]?.toLowerCase();
    if (count && (reviewedMathCount || reviewedOpenElectivePrograms.has(programName))) {
      return [{ ...block, selection_count: { two: 2, three: 3, four: 4, five: 5 }[count] }];
    }
    if (programName === "Business Technology Management" && /^\* ITM 415 and ITM 706 will be timetabled in either 5th or 6th semester\.$/.test(text)) {
      return [{ ...block, kind: "curriculum_note", course_codes: [] }];
    }
    if (reviewedGradingNotePrograms.has(programName)
        && /^(?:\*+\s*)?[A-Z]{2,4} (?:\d{3}|\d{2}A\/B)\b.*(?:has a (?:GPA weight|course count)|have a GPA weight|is a two-term course)/i.test(text)) {
      return [{ ...block, kind: "curriculum_note", course_codes: [] }];
    }
    if (programName === "Fashion" && text === "CORE ELECTIVE: Two courses from Table I (opens in new window) Two courses from Table II or III (opens in new window) *") {
      assert.equal(block.links?.length, 2, "Fashion Semester 3 must link both core elective tables");
      return [
        { ...block, text: "CORE ELECTIVE: Two courses from Table I", links: block.links.filter(({ url }) => url.endsWith("/core_table_i/")) },
        { ...block, text: "CORE ELECTIVE: Two courses from Table II or III", links: block.links.filter(({ url }) => url.endsWith("/core_table_ii_iii/")) },
      ].map((choice) => {
        assert.equal(choice.links.length, 1, "Fashion Semester 3 must bind each count to its official table");
        return choice;
      });
    }
    return [block];
  });
}

function extractNormalizedSequences(program, evidenceBlocks, academicTableSources) {
  const sequences = [];
  const mathematics = program.name === "Mathematics and Its Applications";
  const businessTechnology = program.name === "Business Technology Management";
  const termMarker = mathematics ? /^(\d+)(?:st|nd|rd|th) Semester(?: \((Offered in Winter Term Only)\))?$/i
    : businessTechnology ? /^(\d+)(?:st|nd|rd|th) Semester(?: \((Offered in (?:Winter|Fall) Only)\))?$/i : semesterMarker;
  const linksByText = evidenceLinksByText(evidenceBlocks, academicTableSources);
  const periodRecords = [...(program.curriculum_periods ?? [])];
  let periodRecordIndex = 0;
  let trackContext = "";
  for (const section of program.curriculum_sections ?? []) {
    if (!periodHeading.test(section.heading)) {
      if (/\b(?:Major|Option|Stream|Degree Completion|Entry Program)\b/i.test(section.heading)) trackContext = section.heading;
      else if (!/Full-Time|Part-Time|Co-Op|Co-operative/i.test(section.heading)) trackContext = "";
      continue;
    }
    const periodRecord = periodRecords[periodRecordIndex++];
    const context = periodRecord?.heading_path?.slice(0, -1) ?? [];
    if (trackContext && !context.includes(trackContext)) context.unshift(trackContext);
    const reviewedMathCount = mathematics && (context.includes("Regular, Full-Time Four-Year Program and Five-Year Co-op Program")
      || (section.heading === "7th & 8th Semester" && context.some((heading) =>
        /^Computer Science Option, Full-Time Four-Year Program and Five-Year Co-Op Program$|^Economics Option, Full-Time Four-Year Program and Five-Year Co-Op Program$/.test(heading))));
    const allowed = [...section.heading.matchAll(/\d+/g)].map((match) => Number(match[0]));
    const workSchedule = ["Criminology", "Economics and Finance", "Geographic Analysis", "History"].includes(program.name);
    const englishSchedule = program.name === "English" && context.includes("Full-Time, Five-Year Co-op Program") && section.heading === "7th & 8th Semester";
    const stopPattern = /^(?:The following (?:table )?shows|The following shows the alternative|Sequence of Academic|A Concentration is|Concentrations$|Addenda and Errata$)/i;
    const sectionStop = section.content.findIndex((text) => stopPattern.test(text)
      || (workSchedule && text === "The sequencing of academic and work terms is shown below:")
      || (englishSchedule && text === "Fall"));
    const academicContent = sectionStop >= 0 ? section.content.slice(0, sectionStop) : section.content;
    const markerIndexes = academicContent
      .map((text, index) => ({ index, match: text.match(termMarker) }))
      .filter((item) => item.match && allowed.includes(Number(item.match[1])));
    const qualifiers = academicContent
      .slice(0, markerIndexes[0]?.index ?? academicContent.length)
      .filter((text) => /admitted|offered|revised|program|option|co-op|full-time|part-time|stream|curriculum/i.test(text));
    if (businessTechnology && markerIndexes[0]?.match[2]) {
      const firstTermNotes = academicContent.slice(markerIndexes[0].index + 1, markerIndexes[1]?.index);
      const cohortNote = firstTermNotes.find((text) => /^(?:Last offered|Revised curriculum begins).*students admitted Fall/i.test(text));
      assert.ok(cohortNote, `Missing BTM co-op cohort note for ${section.heading}`);
      qualifiers.push(cohortNote);
    }
    const semesters = markerIndexes.map((marker, markerIndex) => {
      const end = markerIndexes[markerIndex + 1]?.index ?? academicContent.length;
      const number = Number(marker.match[1]);
      return {
        number,
        blocks: reviewedTermBlocks(academicContent.slice(marker.index + 1, end), program.name, linksByText, reviewedMathCount),
        ...(marker.match[2] ? { curriculum_notes: [marker.match[2]] } : {}),
      };
    });
    const periodBlocks = reviewedTermBlocks(academicContent, program.name, linksByText, reviewedMathCount);
    sequences.push({
      id: `${program.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${sequences.length + 1}`,
      context,
      qualifiers,
      period: section.heading,
      term_numbers: allowed,
      academic_years: [...new Set(allowed.map((number) => Math.ceil(number / 2)))],
      semesters,
      period_blocks: periodBlocks,
      display_mode: semesters.length > 0 ? "semester" : "published_period",
      ...audienceFromQualifiers(qualifiers, context),
    });
  }
  return sequences;
}

function applyVerifiedVariantOverrides(programName, sequences) {
  if (programName !== "Accounting and Finance") return sequences;
  let upperPeriodTrack = 0;
  let major = "";
  return sequences.map((sequence) => {
    if (sequence.period === "5th & 6th Semester") {
      upperPeriodTrack += 1;
      major = upperPeriodTrack <= 2 ? "Accounting Major" : "Finance Major";
    }
    if (!major || !["5th & 6th Semester", "7th & 8th Semester"].includes(sequence.period)) return sequence;
    return {
      ...sequence,
      context: [major, ...sequence.context],
      audience_key: `${major.toLowerCase().replace(/[^a-z0-9]+/g, "-")}--${sequence.audience_key}`,
      audience_label: `${major} - ${sequence.audience_label || sequence.context.join(" - ")}`,
      path_key: `${major.toLowerCase().replace(/[^a-z0-9]+/g, "-")}--${sequence.path_key}`,
      path_label: `${major} - ${sequence.path_label}`,
    };
  });
}

function extractSemesterSequences(program, academicTableSources) {
  const sequences = [];
  const headingStack = new Map();
  const recentTexts = [];
  let sequence;
  let semester;

  for (const block of program.blocks ?? []) {
    if (block.kind === "heading") {
      const level = block.level ?? 9;
      for (const key of [...headingStack.keys()]) {
        if (key >= level) headingStack.delete(key);
      }
      if (periodHeading.test(block.text)) {
        const context = [...headingStack.entries()]
          .sort(([a], [b]) => a - b)
          .map(([, text]) => text)
          .filter((text) => text !== program.title);
        const qualifiers = recentTexts
          .slice(-5)
          .filter((text) => /admitted|offered|program|option|co-op|full-time|part-time|stream|curriculum/i.test(text));
        sequence = {
          id: `${basename(program.source_url).replaceAll("/", "") || "program"}-${sequences.length + 1}`,
          context,
          qualifiers,
          period: block.text,
          semesters: [],
          period_blocks: [],
          allowed_semesters: [...block.text.matchAll(/\d+/g)].map((match) => Number(match[0])),
        };
        sequences.push(sequence);
        semester = undefined;
      } else {
        headingStack.set(level, block.text);
      }
      continue;
    }

    if (block.kind === "text" && block.text) {
      recentTexts.push(block.text);
      if (recentTexts.length > 12) recentTexts.shift();
    }

    const marker = block.kind === "text" ? block.text.match(semesterMarker) : null;
    if (marker && sequence) {
      const number = Number(marker[1]);
      if (!sequence.allowed_semesters.includes(number)) continue;
      if (number === sequence.allowed_semesters[0] && sequence.semesters.some((item) => item.number === number)) {
        sequence = {
          ...sequence,
          id: `${basename(program.source_url).replaceAll("/", "") || "program"}-${sequences.length + 1}`,
          semesters: [],
          period_blocks: [],
        };
        sequences.push(sequence);
      }
      semester = { number, blocks: [] };
      sequence.semesters.push(semester);
      continue;
    }

    if (sequence && ["text", "list_item"].includes(block.kind) && block.text) {
      const compact = compactBlock(block, academicTableSources);
      sequence.period_blocks.push(compact);
      if (semester) semester.blocks.push(compact);
    }
  }

  const normalized = sequences
    .filter((item) => item.semesters.length > 0 || item.period_blocks.length > 0)
    .map((item) => ({
      id: item.id,
      context: item.context,
      qualifiers: item.qualifiers,
      period: item.period,
      term_numbers: item.allowed_semesters,
      academic_years: [...new Set(item.allowed_semesters.map((number) => Math.ceil(number / 2)))],
      semesters: item.semesters,
      period_blocks: item.period_blocks,
      display_mode: item.semesters.length > 0 ? "semester" : "published_period",
    }));
  const unique = new Map();
  for (const item of normalized) {
    const signature = JSON.stringify([item.period, item.semesters, item.period_blocks]);
    if (!unique.has(signature)) unique.set(signature, item);
  }
  return [...unique.values()];
}

const programFiles = (await readdir(collectedPrograms)).filter((name) => name.endsWith(".json")).sort();
const normalizedProgramsSource = await readJson(new URL("programs.json", normalizedRoot));
const programTablesSource = await readJson(new URL("program-tables.json", normalizedRoot));
const academicTableSources = new Set(programTablesSource.records.map((table) => table.evidence.source_url));
const normalizedProgramsByName = new Map(normalizedProgramsSource.records.map((program) => [program.name, program]));
const programs = [];
const curriculumReviews = new Map();
function archivedBlocks({ required, otherBlocks }) {
  const requiredBlocks = required.map((code) => catalogueCodes.has(code)
    ? compactText(code) : { ...compactText(code), course_codes: [], archived_course: code });
  return [compactText("REQUIRED:"), ...requiredBlocks, ...otherBlocks.map((entry) =>
    typeof entry === "string" ? compactText(entry) : {
      ...compactText(entry.text),
      ...(entry.kind === "curriculum_note" ? { kind: entry.kind, course_codes: [] } : {}),
      ...(entry.archived_selection ? { archived_selection: entry.archived_selection } : {}),
      ...(entry.reviewed_table_selection ? { reviewed_table_selection: entry.reviewed_table_selection } : {}),
    })];
}

function reviewedSupplement(record, supplement, tableSources) {
  let semesters;
  if (supplement.headingTerms) {
    const anchor = record.blocks.findIndex(({ kind, text }) => kind === "heading" && text === supplement.anchor);
    assert.ok(anchor >= 0, `Missing official heading: ${supplement.anchor}`);
    const subsequent = record.blocks.slice(anchor + 1);
    const boundary = subsequent.findIndex(({ kind, level }) => kind === "heading" && level === 2);
    const section = subsequent.slice(0, boundary < 0 ? undefined : boundary);
    semesters = supplement.headingTerms.map((heading) => {
      const start = section.findIndex((block) => block.kind === "heading" && block.text === heading);
      assert.ok(start >= 0, `Missing official term: ${heading}`);
      const following = section.slice(start + 1);
      const next = following.findIndex(({ kind }) => kind === "heading");
      const blocks = following.slice(0, next < 0 ? undefined : next)
        .filter((block) => block.text && ["text", "list_item"].includes(block.kind))
        .map((block) => compactBlock(block, tableSources));
      return { number: Number(heading.match(semesterMarker)[1]), blocks };
    });
  } else {
    semesters = (supplement.terms ?? []).map((term) => ({
      number: term.number,
      blocks: archivedBlocks(term),
      archive_notes: term.notes,
      ...(term.academic_year ? { academic_year: term.academic_year } : {}),
      ...(term.curriculum_notes ? { curriculum_notes: term.curriculum_notes } : {}),
    }));
  }
  const termNumbers = supplement.termNumbers ?? semesters.map(({ number }) => number);
  return {
    id: supplement.id,
    context: [supplement.anchor ?? "Verified archived curriculum"],
    qualifiers: supplement.qualifiers ?? [],
    path_key: supplement.id,
    path_label: supplement.anchor ?? "Archived curriculum evidence",
    audience_key: supplement.id,
    audience_label: supplement.anchor ?? "Archived curriculum evidence",
    source_url: supplement.source ?? record.source_url,
    period: supplement.period,
    term_numbers: termNumbers,
    academic_years: [...new Set(termNumbers.map((number) => Math.ceil(number / 2)))],
    semesters,
    period_blocks: supplement.groupedTerm ? archivedBlocks(supplement.groupedTerm) : [],
    ...(supplement.groupedTerm ? { archive_notes: supplement.groupedTerm.notes } : {}),
    display_mode: supplement.groupedTerm ? "published_period" : "semester",
  };
}

for (const file of programFiles) {
  const id = file.replace(/\.json$/, "");
  const record = await readJson(new URL(file, collectedPrograms));
  const normalized = normalizedProgramsByName.get(record.inventory_name || record.title);
  const extractedSequences = normalized ? extractNormalizedSequences(normalized, record.blocks, academicTableSources) : extractSemesterSequences(record, academicTableSources);
  const original = applyVerifiedVariantOverrides(record.inventory_name || record.title, extractedSequences);
  const reviewed = extractReviewedCurriculum(id, record, original, (block) => compactBlock(block, academicTableSources), archivedCurriculum, catalogueCodes);
  const sequences = reviewed?.sequences ?? original;
  const review = reviewed?.routes ? reviewed : curriculumReview(id);
  if (review) curriculumReviews.set(id, review);
  for (const supplement of review?.supplements ?? []) sequences.push(reviewedSupplement(record, supplement, academicTableSources));
  const periodGroups = Map.groupBy(sequences, (item) => item.period);
  const variantGroups = [...periodGroups.values()].filter((items) => new Set(items.map((item) => JSON.stringify(item.semesters))).size > 1);
  const variantsSeparated = variantGroups.length > 0 && variantGroups.every((items) => {
    const keys = items.map((item) => item.audience_key);
    return keys.every((key) => key && key !== "shared") && new Set(keys).size === keys.length;
  });
  const variantsNeedReview = variantGroups.length > 0 && !variantsSeparated;
  programs.push({
    id,
    name: record.inventory_name || record.title,
    title: record.title,
    source: record.source_url,
    source_sha256: record.source_sha256,
    sequences,
    review_flags: [
      ...(sequences.some((item) => item.display_mode === "published_period") ? ["official_source_does_not_split_every_period_by_semester"] : []),
      ...(variantsSeparated ? ["curriculum_variants_separated"] : []),
      ...(variantsNeedReview ? ["multiple_curriculum_variants_detected"] : []),
    ],
  });
}

const minorsSource = await readJson(new URL("minors.json", normalizedRoot));
const compatibilitySource = await readJson(new URL("major-minor-compatibility.json", normalizedRoot));
const unresolvedSource = await readJson(new URL("unresolved-course-references.json", normalizedRoot));
const lowerLiberalSource = await readJson(new URL("lower-level-liberal-studies-table-a.json", sharedRoot));
const upperLiberalSource = await readJson(new URL("upper-level-liberal-studies-table-b.json", sharedRoot));
const openElectiveSource = await readJson(new URL("open-electives.json", sharedRoot));
const programNames = programs.map((program) => program.name);

for (const program of programs) {
  program.unresolved_references = unresolvedSource.records
    .filter((record) => record.occurrences.some((occurrence) => occurrence.source_url.startsWith(program.source)))
    .map((record) => ({ code: record.code, classification: record.classification }));
  program.publication_status = program.review_flags.includes("multiple_curriculum_variants_detected")
    ? "manual_variant_review"
    : program.review_flags.includes("official_source_does_not_split_every_period_by_semester")
      ? "published_period_only"
      : "semester_ready";
}

const minorAuditByName = new Map(minorCardinalityAudit.minors.map((minor) => [minor.minor, minor]));
const reviewedMinorNotes = new Map();
for (const [name, file, patterns] of [
  ["Finance", "finance.json", [/^Students that have completed AFF courses and .*approved by the department/, /^\* Hospitality and Tourism Management students will take HTA 602 .* in place of FIN 300/]],
  ["Biology", "biology.json", [/^This minor cannot be taken in conjunction with the Minor in Biomedical Sciences\./]],
]) {
  const record = await readJson(new URL(`collected/minors/${file}`, calendarRoot));
  reviewedMinorNotes.set(name, patterns.map((pattern) => {
    const note = record.blocks.find(({ text }) => pattern.test(text));
    assert.ok(note, `Missing reviewed ${name} minor condition: ${pattern}`);
    return note.text;
  }));
}
const minors = minorsSource.records.map((minor) => ({
  name: minor.name,
  title: minor.official_title,
  required_course_count: minor.required_course_count,
  exclusions: minor.excluded_programs_or_plans,
  groups: minor.curriculum_groups,
  notes: minor.published_notes,
  source: minor.evidence.source_url,
  structured_requirements: buildMinorStructuredRequirements(minor, minorAuditByName.get(minor.name), catalogueCodes, reviewedMinorNotes.get(minor.name)),
}));

const candidateConditions = new Map(reviewedStructuredRules.table_candidate_conditions.map((rule) => [`${rule.table_url}\0${rule.course_code}`, rule]));
const compatibilityOmissions = [];
const programTables = programTablesSource.records.map((table) => {
  const conditioned = new Map(table.course_codes_referenced.map((code) => [code, candidateConditions.get(`${table.evidence.source_url}\0${code}`)]).filter(([, rule]) => rule));
  for (const [code, rule] of conditioned) compatibilityOmissions.push({ owner: table.name, source_url: table.evidence.source_url, course_code: code, reason: rule.legacy_behavior, raw_text: rule.raw_text });
  const legacyCodes = table.course_codes_referenced.filter((code) => !conditioned.has(code));
  return {
    name: table.name,
    title: table.title,
    course_codes: legacyCodes,
    rules: table.sections.filter((section) => section.level === 1).flatMap((section) => section.content.filter((text) => /must|required|minimum|maximum|no more than|choose|select/i.test(text))),
    groups: table.sections.filter((section) => section.course_codes.length > 0).map((section) => ({ label: section.heading, course_codes: section.course_codes.filter((code) => !conditioned.has(code)) })),
    source: table.evidence.source_url,
    structured_candidates: table.course_codes_referenced.map((code) => {
      const rule = conditioned.get(code);
      const known = catalogueCodes.has(code);
      const leaf = { id: stableRequirementId("table-candidate", table.evidence.source_url, code), type: known ? "course_reference" : "unresolved", course_code: code, raw_text: code, provenance: { ...table.evidence, evidence_id: `${table.evidence.source_sha256}:${code}` }, validation: { status: known ? "proven" : "unresolved", diagnostic: known ? null : "Official table reference is absent from the current catalogue." } };
      return rule ? { id: rule.id, type: "conditional", raw_text: rule.raw_text, predicate: rule.predicate, context_resolution: "manual_until_phase_4d", provenance: rule.provenance, validation: { status: "proven", diagnostic: "Admission cohort is not yet collected by the UI." }, children: [leaf] } : leaf;
    }),
  };
});

const sharedRequirements = {
  lower_liberal: {
    label: "Lower Liberal",
    source: lowerLiberalSource.source_url,
    course_codes: liberalTableCodes(lowerLiberalSource),
    restrictions: auditRestrictionRecords(liberalRestrictions(lowerLiberalSource), programNames, catalogue.courses, lowerLiberalSource.source_url),
  },
  upper_liberal: {
    label: "Upper Liberal",
    source: upperLiberalSource.source_url,
    course_codes: liberalTableCodes(upperLiberalSource),
    restrictions: auditRestrictionRecords(liberalRestrictions(upperLiberalSource), programNames, catalogue.courses, upperLiberalSource.source_url),
  },
  open_elective: {
    label: "Open Elective",
    source: openElectiveSource.source_url,
    restrictions: auditOpenElectiveRestrictions(openElectiveSource, programNames, catalogue.courses),
    policy: openElectivePolicy(openElectiveSource, await readJson(new URL("computer-science.json", collectedPrograms)), programNames),
  },
};

const restrictionRecords = Object.values(sharedRequirements).flatMap((requirement) => requirement.restrictions);
const restrictionClauses = restrictionRecords.flatMap((record) => record.clauses);
const countBy = (values) => Object.fromEntries([...Map.groupBy(values, (value) => value).entries()].map(([value, items]) => [value, items.length]));
const restrictionAudit = {
  records: restrictionRecords.length,
  associations: countBy(restrictionRecords.map((record) => record.association_status)),
  clause_statuses: countBy(restrictionClauses.map((clause) => clause.status)),
  categories: countBy(restrictionClauses.flatMap((clause) => clause.categories)),
  unresolved_program_labels: restrictionRecords.filter((record) => record.association_status === "unresolved").map((record) => record.program_label),
  unresolved_clauses: restrictionClauses.filter((clause) => clause.status === "unresolved").map((clause) => clause.text),
};
const prerequisiteAudit = auditPrerequisiteExpressions(catalogue.courses, {
  programNames,
  unresolvedReferences: unresolvedSource.records,
});

const tableSources = new Set(programTables.map((table) => table.source));
const sharedSources = Object.fromEntries(Object.entries(sharedRequirements).map(([key, requirement]) => [key, requirement.source]));
const linkedByProgram = Map.groupBy(linkedProseInventory.records, (record) => record.program.name);
const linkedOverrides = new Map(reviewedStructuredRules.linked_prose_additions.map((record) => [record.record_id, record]));
const mediaFixture = structuredFixtures.fixtures.find((fixture) => fixture.name === "media-production-alternatives");
const mediaRule = reviewedStructuredRules.table_candidate_conditions.find((rule) => rule.course_code === "RTA 210");
for (const program of programs) {
  const linkedRecords = linkedByProgram.get(program.name) ?? [];
  const reviewedHierarchies = [];
  if (program.source === mediaFixture.root.provenance.source_url) {
    const semesterSeven = hydrateReviewedTree(mediaFixture.root);
    delete semesterSeven.placement;
    reviewedHierarchies.push({
      root: semesterSeven,
      record_ids: ["media-7-8-plus-one-table"],
      placement: { path_key_contains: "full-time-four-year-program-for-students-admitted-fall-2026-and-after", period: "7th & 8th Semester", term: 7, order: 1 },
      segment_heading: "REQUIRED GROUP 1: Choose one of the following four options",
      match: /^(?:REQUIRED GROUP 1|Option [1-4]:|RTA 70[1-3]|Two courses from|Plus one course from)/i,
    });
    reviewedHierarchies.push({
      root: buildReviewedMediaSemesterEight(reviewedStructuredRules.media_semester_8_groups, { sourceUrl: program.source, tableUrl: mediaRule.table_url, catalogueCodes }),
      record_ids: ["media-7-8-plus-one-table", "media-8-two-table-no-article", "media-8-option4-two-table", "media-8-internship-plus-one"],
      placement: { path_key_contains: "full-time-four-year-program-for-students-admitted-fall-2026-and-after", period: "7th & 8th Semester", term: 8, order: 1 },
      segment_heading: "REQUIRED GROUP 1: Choose one of the following four options",
      segment_end: "term",
      match: /^(?:REQUIRED GROUP [12]|Option [1-4]:|RTA (?:704|705|888)|Two courses from|Plus one course from)/i,
    });
  }
  const review = curriculumReviews.get(program.id);
  program.structured_requirements = buildProgramStructuredRequirements(program, {
    tableSources,
    sharedSources,
    catalogueCodes,
    linkedRecords,
    linkedOverrides,
    reviewedAlternativeGroups: reviewedStructuredRules.reviewed_alternative_groups,
    reviewedHierarchies,
    includeSourceSequenceIds: Boolean(review),
  });
  if (review) program.curriculum_paths = assembleCurriculumPaths(program, review);
  for (const record of linkedRecords.filter((item) => item.classification.primary !== "informational")) {
    let omittedOccurrences = 0;
    for (const sequence of program.sequences.filter((item) => item.period === record.placement.period)) {
      for (const semester of sequence.semesters) {
        const before = semester.blocks.length;
        semester.blocks = semester.blocks.filter((block) => block.text !== record.raw_text);
        omittedOccurrences += before - semester.blocks.length;
      }
      const before = sequence.period_blocks.length;
      sequence.period_blocks = sequence.period_blocks.filter((block) => block.text !== record.raw_text);
      omittedOccurrences += before - sequence.period_blocks.length;
    }
    compatibilityOmissions.push({ owner: program.name, requirement_id: record.id, source_url: record.program.url, reason: "ambiguous_linked_prose_available_only_as_structured_requirement", occurrences: omittedOccurrences, raw_text: record.raw_text });
  }
}

const dataset = {
  metadata: {
    calendar_year: "2026-2027",
    authority: "Toronto Metropolitan University Undergraduate Calendar",
    generated_at: new Date().toISOString(),
    publication_status: "review_required",
    restriction_audit: restrictionAudit,
    prerequisite_audit: prerequisiteAudit,
    structured_requirement_audit: null,
  },
  counts: {
    programs: programs.length,
    minors: minors.length,
    compatibility_assessments: compatibilitySource.records.length,
    program_tables: programTables.length,
    unresolved_references: unresolvedSource.records.length,
    programs_with_individual_semesters: programs.filter((program) => program.sequences.some((item) => item.display_mode === "semester")).length,
    programs_with_grouped_periods: programs.filter((program) => program.sequences.some((item) => item.display_mode === "published_period")).length,
    programs_with_multiple_variants: programs.filter((program) => program.review_flags.includes("multiple_curriculum_variants_detected")).length,
    programs_with_separated_variants: programs.filter((program) => program.review_flags.includes("curriculum_variants_separated")).length,
    structured_programs: programs.filter((program) => program.structured_requirements).length,
    structured_minors: minors.filter((minor) => minor.structured_requirements).length,
  },
  programs,
  minors,
  program_tables: programTables,
  shared_requirements: sharedRequirements,
  compatibility: compatibilitySource.records,
  unresolved_references: unresolvedSource.records,
  structured_compatibility_omissions: compatibilityOmissions,
};

validateStructuredDataset(dataset, catalogueCodes);
validateStructuredUiReadiness(dataset, catalogueCodes);
const uiReadinessReport = buildStructuredUiReadinessReport(dataset);
dataset.metadata.structured_requirement_audit = {
  ...summarizeStructuredDataset(dataset),
  linked_prose_records: linkedProseInventory.records.length,
  linked_prose_proven: linkedProseInventory.records.filter((record) => record.confidence === "proven").length,
  linked_prose_partially_proven: linkedProseInventory.records.filter((record) => record.confidence === "partially_proven").length,
  compatibility_omissions: compatibilityOmissions.length,
};

await mkdir(new URL("public/data/", root), { recursive: true });
await writeFile(output, `${JSON.stringify(dataset)}\n`);
const publicationReport = {
  calendar_year: "2026-2027",
  generated_at: dataset.metadata.generated_at,
  counts: Object.fromEntries(["semester_ready", "published_period_only", "manual_variant_review"].map((status) => [status, programs.filter((program) => program.publication_status === status).length])),
  programs: programs.map((program) => ({
    id: program.id,
    name: program.name,
    source: program.source,
    publication_status: program.publication_status,
    review_flags: program.review_flags,
    unresolved_references: program.unresolved_references,
  })),
};
await writeFile(new URL("research/calendar-2026-2027/normalized/site-publication-report.json", root), `${JSON.stringify(publicationReport, null, 2)}\n`);
await writeFile(new URL("research/phase-4c/structured-ui-readiness-report.json", root), `${JSON.stringify(uiReadinessReport, null, 2)}\n`);
await writeFile(new URL("research/phase-4c/structured-requirement-generation-report.json", root), `${JSON.stringify({
  schema_version: "phase-4c-production-1",
  generated_at: dataset.metadata.generated_at,
  determinism: {
    volatile_timestamp_fields_excluded_from_substantive_hash: [
      "public/data/course-atlas.json:metadata.generated_at",
      "research/calendar-2026-2027/normalized/site-publication-report.json:generated_at",
      "research/phase-4c/structured-requirement-generation-report.json:generated_at",
    ],
  },
  counts: dataset.metadata.structured_requirement_audit,
  compatibility_omissions: compatibilityOmissions,
  condition_classifications: Object.fromEntries([...Map.groupBy(minors.flatMap((minor) => minor.structured_requirements.evidence_nodes).filter((node) => node.condition_classification), (node) => node.condition_classification.category)].map(([category, nodes]) => [category, nodes.map((node) => ({ id: node.id, raw_text: node.raw_text, source_url: node.provenance.source_url }))])),
}, null, 2)}\n`);
console.log(`Wrote ${programs.length} programs and ${minors.length} minors to ${output.pathname}`);
