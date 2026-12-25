import assert from "node:assert/strict";

const archive = (year) => `https://www.torontomu.ca/calendar/${year}-${year + 1}/`;
const firstYearArchives = [2025, 2024, 2023];
const firstYear = "1st & 2nd Semester";
const secondYear = "3rd & 4th Semester";
const thirdYear = "5th & 6th Semester";
const fullTime = "Full-time regular / co-op";
const oldBiomedical = "full-time-four-year-program-and-full-time-five-year-co-op-program-for-students-admitted-fall-2025-and-before";
const newBiomedical = "full-time-four-year-program-and-full-time-five-year-co-op-program-for-students-admitted-fall-2026-and-after";
const engineering = "full-time-four-year-program-and-five-year-co-op-program";
const biologyOptions = [
  ["regular", "Regular", "regular-full-time-four-year-program-and-five-year-co-op-program", [6, 7]],
  ["biophysics", "Biophysics", "biophysics-option-full-time-four-year-program-and-five-year-co-op-program", [8, 9]],
  ["bioinformatics", "Bioinformatics and Computational Biology", "bioinformatics-and-computational-biology-option-full-time-four-year-program-and-five-year-co-op-program", [10, 11]],
  ["environmental", "Environmental Biology", "environmental-biology-option-full-time-four-year-program-and-five-year-co-op-program", ["environmental-year-3", 12]],
];

const ref = (id, path, firstTerm) => ({ id, path, firstTerm });
const yearRefs = (start, paths, firstTerm = 1) => paths.map((path, index) => ref(start + index, path, firstTerm + index * 2));
const linked = (label, url) => ({ label, url });
const archiveTerm = (number, required, notes, otherBlocks = []) => ({ number, required, notes, otherBlocks });
const lowerLiberal = (year) => linked("One lower-level Liberal Studies course from archived Table A", archive(year) + "liberal-studies/table_a/");
const upperLiberal = (year) => linked("One upper-level Liberal Studies course from archived Table B", archive(year) + "liberal-studies/table_b/");
const openElectiveRules = (year) => archive(year) + (year === 2023 ? "open-elective-table/" : "open-electives/");
const archivedOpenElective = (year) => ({
  text: "One Open Elective",
  archived_selection: { minimum: 1, source_url: openElectiveRules(year) },
});
const archivedTableChoice = (text, minimum, source_url) => ({
  text, archived_selection: { minimum, source_url, reference_only: true },
});
const referenceChoice = (text, minimum, source_url, condition) => ({
  text, reviewed_table_selection: { minimum, source_url, condition },
});
const archivedFirst = ["BLG 143", "CHY 103", "MTH 131", "PCS 120", "SCI 180"];

// Approved associations are exact references to published curriculum segments.
// A shared segment can appear in several routes without copying its requirements.
export function curriculumReview(programId) {
  switch (programId) {
    case "biomedical-sciences":
      return {
        supplements: [...firstYearArchives.map((year) => ({
          id: `archive-first-year-${year}`, period: firstYear, source: archive(year) + "programs/science/biomedical_sci/",
          terms: [
            archiveTerm(1, archivedFirst, [lowerLiberal(year)], ["SCI 180 is graded pass/fail."]),
            archiveTerm(2, ["BLG 144", "CHY 113", "PCS 130", "PSY 102"],
              year === 2025 ? [linked("One archived Open Elective", openElectiveRules(year))] : [],
              year === 2025 ? [] : [archivedOpenElective(year)]),
          ],
        })), {
          id: "archive-second-year-2024", period: secondYear, source: archive(2024) + "programs/science/biomedical_sci/",
          termNumbers: [3, 4],
          groupedTerm: archiveTerm(null, ["BCH 261", "BLG 151", "BLG 311", "BLG 400", "BLG 411", "BMS 600", "CHY 142", "MTH 380"],
            [lowerLiberal(2024)], [archivedOpenElective(2024)]),
        }],
        routes: [
          route(newBiomedical, "Fall 2026 and after", fullTime,
            [ref(4, newBiomedical + "--fall-2026-after", 1), ref(5, newBiomedical, 3), ref(6, newBiomedical, 5), ref(7, newBiomedical, 7)]),
          route("fall-2025", "Fall 2025", fullTime, ["archive-first-year-2025", ref(1, oldBiomedical, 3), ref(2, oldBiomedical, 5), ref(3, oldBiomedical, 7)]),
          route("fall-2024", "Fall 2024", fullTime, ["archive-first-year-2024", ref(1, oldBiomedical, 3), ref(2, oldBiomedical, 5)]),
          route("fall-2023", "Fall 2023", fullTime, ["archive-first-year-2023", "archive-second-year-2024", ref(2, oldBiomedical, 5), ref(3, oldBiomedical, 7)]),
          route(oldBiomedical, "Before Fall 2023", fullTime, [ref(1, oldBiomedical, 3), ref(2, oldBiomedical, 5), ref(3, oldBiomedical, 7)]),
        ],
      };
    case "chemistry":
      return { routes: [
        ...["regular-program", "applied-physics-option"].map((kind, index) => {
          const key = kind + "-full-time-four-year-program-and-five-year-co-op-program";
          const start = 2 + index * 3;
          return route(key, null, index === 0 ? "Regular / co-op" : "Applied Physics / co-op",
            [ref(1, "program-overview-curriculum-information", 1), ...[3, 5, 7].map((term, offset) => ref(start + offset, key, term))]);
        }),
      ] };
    case "biology":
      return {
        supplements: [...firstYearArchives.map((year) => ({
          id: `archive-first-year-${year}`, period: firstYear, source: archive(year) + "programs/science/biology/",
          terms: [
            archiveTerm(1, archivedFirst, [], ["REQUIRED GROUP 1: One course from the following:", "CPS 109", "CPS 118", "SCI 180 is graded pass/fail."]),
            archiveTerm(2, ["BLG 144", "CHY 113", "MTH 231", "PCS 130"], [lowerLiberal(year)]),
          ],
        })), {
          id: "environmental-year-3", period: thirdYear,
          headingTerms: ["5th Semester", "6th Semester"],
          anchor: "Biology - Environmental Biology Option (for students admitted Fall 2025 and before)",
        }],
        routes: [
          route("fall-2026-and-after", "Fall 2026 and after", fullTime,
            [1, 3, 5, 7].map((term, index) => ref(index + 1, "program-advisory-council", term))),
          ...biologyOptions.flatMap(([id, label, key, ids]) => {
            const shared = [ref(5, "biology-first-two-years-common-for-all-options", 3),
              ...ids.map((seq, index) => typeof seq === "string" ? seq : ref(seq, key, 5 + index * 2))];
            return [
              ...firstYearArchives.map((year) => route(`${id}-fall-${year}`, `Fall ${year}`, label + " / co-op", [`archive-first-year-${year}`, ...shared])),
              route(id + "-before-fall-2023", "Before Fall 2023", label + " / co-op", shared),
            ];
          }),
        ],
      };
    case "chemical-engineering-co-operative-program": {
      const key = "full-time-five-year-co-op-program";
      const current = key + "--fall-2022-after";
      const chemicalArchive = (year) => archive(year) + "programs/feas/chemical/";
      const historicalCore = (count) => archivedTableChoice(
        `${count === 2 ? "Two" : "Three"} courses from archived Core Elective Table I`, count, chemicalArchive(2025) + "table_i/",
      );
      return {
        supplements: [{
          id: "chemical-legacy-third-year", period: thirdYear, source: chemicalArchive(2024),
          terms: [
            { ...archiveTerm(5, ["CHE 307", "CHE 308", "CHE 309", "CHE 331", "CHE 338"], [],
              [archivedTableChoice("One lower-level Liberal Studies course from archived Table A", 1, archive(2024) + "liberal-studies/table_a/")]),
              academic_year: 3, curriculum_notes: ["Winter. Year 2 Spring/Summer is WKT 401 and Year 3 Fall is WKT 500."] },
            { ...archiveTerm(6, ["CHE 312", "CHE 315", "CHE 318", "CHE 319", "CHE 617"], [],
              ["LIBERAL STUDIES: One course from the following:", "ENG 503", "GEO 702", "HST 701", "PHL 709", "POL 507"]),
              academic_year: 4, curriculum_notes: ["Fall, after WKT 501 in Year 3 Spring/Summer. Year 4 Winter is WKT 601 and Spring/Summer is WKT 602. The archived co-op route requires four successfully completed work terms."] },
          ],
        }, {
          id: "chemical-legacy-final-year", period: "7th & 8th Semester", source: chemicalArchive(2025),
          terms: [
            { ...archiveTerm(7, ["CHE 44A/B", "CHE 413", "CHE 415", "CHE 430"], [], [historicalCore(2)]),
              academic_year: 5, curriculum_notes: ["Fall. CHE 44A/B is a multi-term course."] },
            { ...archiveTerm(8, ["CEN 800", "CHE 44A/B"], [], [
              archivedTableChoice("One upper-level Liberal Studies course from archived Table B", 1, archive(2025) + "liberal-studies/table_b/"), historicalCore(3),
            ]), academic_year: 5, curriculum_notes: ["Winter."] },
          ],
        }],
        routes: [
          route(current, "Fall 2022 and after", "Chemical Engineering co-op", [...yearRefs(1, [key, key, key]), ref(4, current, 7)]),
          route(key, "Fall 2021 and earlier", "Chemical Engineering co-op", ["chemical-legacy-third-year", "chemical-legacy-final-year"]),
        ],
      };
    }
    case "computer-engineering": {
      const common = "computer-engineering-common-first-two-years";
      const first = ref(1, common, 1);
      const second = ref(2, common, 3);
      const archivedSecond = "computer-engineering-legacy-second-year";
      return {
        supplements: [{
          id: archivedSecond, period: secondYear,
          source: "https://www.torontomu.ca/content/dam/senate/senate-meetings/reports/ASCReports/2021-2022/May_3_2022.pdf#page=9",
          terms: [
            archiveTerm(3, ["COE 318", "COE 328", "ELE 302", "MTH 312", "PCS 224"], []),
            archiveTerm(4, ["CMN 432", "COE 428", "COE 528", "ELE 404", "MTH 314"], []),
          ],
        }],
        routes: [[engineering, "Computer Engineering", 3], ["software-engineering-option-" + engineering, "Software Engineering option", 6]]
          .flatMap(([key, track, third]) => {
            const mid = ref(third, key, 5);
            const revised = key + "--fall-2023-after";
            const teachout = key + "--fall-2022-before";
            const end = ref(third + 2, revised, 7);
            return [
              route(revised, "Fall 2024 and after", track + " regular / co-op", [first, second, mid, end]),
              route(key + "--fall-2023", "Fall 2023", track + " regular / co-op", [first, archivedSecond, mid, end]),
              route(teachout, "Fall 2022", track + " co-op", [first, archivedSecond, mid, ref(third + 1, teachout, 7)]),
            ];
          }),
      };
    }
    case "electrical-engineering": {
      const start = [ref(1, engineering, 1), ref(2, engineering, 3)];
      const end = ref(4, engineering, 7);
      return {
        supplements: [2025, 2024].map((year) => ({
          id: `archive-third-year-${year}`, period: thirdYear, source: archive(year) + "programs/feas/electrical/",
          terms: [
            archiveTerm(5, ["COE 538", "ELE 504", "ELE 531", "ELE 532", "MTH 514"], [lowerLiberal(year)]),
            archiveTerm(6, ["ELE 632", "ELE 635", "ELE 637", "ELE 639", "MEC 511"], [upperLiberal(year)]),
          ],
        })),
        routes: [
          route(engineering + "--fall-2024-after", "Fall 2024 and after", fullTime, [...start, ref(3, engineering + "--fall-2024-after", 5), end]),
          ...[2023, 2022].map((year) => route(`fall-${year}`, `Fall ${year}`, fullTime, [...start, `archive-third-year-${year + 2}`, end])),
          route(engineering, "Before Fall 2022", fullTime, [...start, end]),
        ],
      };
    }
    case "fashion": {
      const regular = "full-time-four-year-program";
      const current = regular + "--fall-2026-after";
      const shared = yearRefs(2, [regular, regular, regular], 3);
      return { routes: [
        route(current, "Fall 2026 and after", "Full-time", [ref(1, current, 1), ...shared]),
        route(regular, "Before Fall 2026", "Full-time", shared),
      ] };
    }
    case "english": {
      const regular = "full-time-four-year-program";
      const coOp = "full-time-five-year-co-op-program";
      const englishArchive = archive(2025) + "programs/arts/english/";
      const worksheet = "https://www.torontomu.ca/content/dam/arts/students/undergraduate/new-students/2024-2025_enrollment_worksheets/ENG_Enrollment_Worksheet.pdf#page=1";
      const elective = archivedTableChoice("One archived Table I course or one archived Open Elective", 1, englishArchive);
      const literature = ["CORE ELECTIVE GROUP 1: One course from the following:", "ENG 421", "ENG 422", "ENG 531", "ENG 632", "ENG 634", "ENG 635"];
      const practicum = ["CORE ELECTIVE (PRACTICUM): One course from the following:", "ENG 302", "ENG 304", "ENG 306", "ENG 307", "ENG 308", "ENG 340", "ENG 390"];
      const lower = (count) => archivedTableChoice(`${count === 1 ? "One course" : "Two courses"} from archived Lower Level Liberal Studies Table A`, count, archive(2025) + "liberal-studies/table_a/");
      const core = archivedTableChoice("Three courses from archived Core Elective Table II", 3, englishArchive + "table_ii/");
      return {
        supplements: [{
          id: "english-fall-2024-first-year", source: worksheet, period: firstYear,
          terms: [
            archiveTerm(1, ["SSH 205", "ENG 110"], []),
            { ...archiveTerm(2, ["ENG 208"], []), curriculum_notes: [
              "The Fall 2024 worksheet lists Critical Thinking here, but repeats the SSH 205 code used for Academic Writing and Research in Semester 1. Confirm the intended SSH 105 enrolment with TMU.",
            ] },
          ].map((term) => ({
            ...term, otherBlocks: [
              referenceChoice("Two Table I courses", 2, worksheet, "The first year requires two Humanities and two Social Sciences courses, with no more than two from one subject area."),
              referenceChoice("One Open Elective", 1, worksheet, "Use the rules for this archived cohort."),
            ],
          })),
        }, {
          id: "english-regular-fall-2024-second-year", source: englishArchive, period: secondYear, termNumbers: [3, 4],
          groupedTerm: archiveTerm(null, ["ENG 810", "SSH 301"], [], [lower(2), ...practicum, ...literature, core, elective]),
        }, {
          id: "english-co-op-fall-2024-second-year", source: englishArchive, period: secondYear,
          terms: [
            { ...archiveTerm(3, ["ENG 810", "SSH 301"], [], [lower(1), ...literature, elective]),
              curriculum_notes: ["Year 2 Fall. Complete SSH 104 before the first work term. WKT 150 is in Year 2 Winter."] },
            { ...archiveTerm(4, [], [], [...practicum, core, lower(1)]), academic_year: 3,
              curriculum_notes: ["Year 3 Winter, after WKT 250 in Fall. WKT 350 follows in Spring/Summer."] },
          ],
        }],
        routes: [[regular, "Full-time regular", 1, "english-regular-fall-2024-second-year"],
          [coOp, "Full-time co-op", 5, "english-co-op-fall-2024-second-year"]].flatMap(([key, label, first, archiveId]) => {
          const revision = key + "--fall-2025-after";
          const late = yearRefs(first + 2, [key, key], 5);
          return [
            route(revision, "Fall 2025 and after", label, [ref(first, key, 1), ref(first + 1, revision, 3), ...late]),
            route(key + "--fall-2024", "Fall 2024", label, ["english-fall-2024-first-year", archiveId, ...late]),
          ];
        }),
      };
    }
    case "geographic-analysis": {
      const regular = "full-time-four-year-program-for-students-admitted-fall-2024-and-before";
      const coOp = "full-time-five-year-co-op-program-for-students-admitted-fall-2024-and-after";
      const geoArchive = archive(2025) + "programs/arts/geographic/";
      const old = regular + "--fall-2024-before";
      const transition = regular + "--fall-2023-before";
      const upper = [ref(6, coOp, 5), ref(7, coOp + "--fall-2024-after", 7)];
      const geoRequired = ["GEO 171", "GEO 241", "GEO 361", "GEO 441"];
      const foundations = ["GEO 221", "GEO 231", "GEO 313", "GEO 351", "GEO 411", "GEO 421"];
      const lower = archivedTableChoice("Two lower-level Liberal Studies courses from archived Table A", 2, archive(2025) + "liberal-studies/table_a/");
      const open = archivedTableChoice("One archived Open Elective", 1, openElectiveRules(2025));
      return {
        supplements: [{
          id: "geographic-regular-fall-2024-second-year", source: geoArchive, period: secondYear, termNumbers: [3, 4],
          groupedTerm: archiveTerm(null, geoRequired, [], ["CORE ELECTIVE (Field Foundation): Three courses from the following:", ...foundations, lower, open]),
        }, {
          id: "geographic-co-op-fall-2024-second-year", source: geoArchive, period: secondYear,
          terms: [
            archiveTerm(3, geoRequired, [], ["CORE ELECTIVE (Field Foundation): One course from the following:", ...foundations]),
            { ...archiveTerm(4, [], [], ["CORE ELECTIVE (Field Foundation): Two courses from the following:", ...foundations, lower, open]),
              curriculum_notes: ["WKT 150 follows in Year 2 Spring/Summer."] },
          ],
        }],
        routes: [
          route(coOp + "--fall-2025-after", "Fall 2025 and after", "Full-time co-op", [ref(4, coOp, 1), ref(5, coOp, 3), ...upper]),
          route(coOp + "--fall-2024", "Fall 2024", "Full-time co-op", [ref(4, coOp, 1), "geographic-co-op-fall-2024-second-year", ...upper]),
          route(old, "Fall 2024", "Full-time regular", ["geographic-regular-fall-2024-second-year", ref(1, old, 5), ref(3, old, 7)]),
          route(transition, "Fall 2023 and earlier", "Full-time regular", [ref(1, old, 5), ref(2, transition, 7)]),
        ],
      };
    }
    case "history-and-politics-and-governance-double-major": {
      const regular = "full-time-four-year-program";
      const revised = regular + "--fall-2025-after";
      const historyArchive = archive(2025) + "programs/arts/history_politics_governance/";
      const historyOptions = ["HIS 104", "HIS 105", "HIS 106", "HIS 107", "HIS 238", "HIS 248", "HIS 265", "HIS 275",
        "HIS 277", "HIS 279", "HIS 338", "HIS 348", "HIS 350", "HIS 377", "HIS 379", "HIS 392", "HIS 461", "HIS 462", "HIS 475", "HIS 490"];
      return {
        supplements: [{
          id: "history-politics-fall-2024-second-year", source: historyArchive, period: secondYear, termNumbers: [3, 4],
          qualifiers: ["A maximum of four Liberal Studies HST courses may substitute for HIS courses across the double major."],
          groupedTerm: archiveTerm(null, ["HIS 401", "POG 230", "SSH 301"], [], [
            "REQUIRED GROUP 1: Two courses from the following:", "POG 210", "POG 214", "POG 225", "POG 235", "POG 240",
            "REQUIRED GROUP 2: Two of the following courses, not previously taken:", "Any two HST courses numbered between HST 100 and HST 499", ...historyOptions,
            archivedTableChoice("One archived Table I course or one archived Open Elective", 1, historyArchive),
            archivedTableChoice("Two lower-level Liberal Studies courses from archived Table A", 2, archive(2025) + "liberal-studies/table_a/"),
          ]),
        }],
        routes: [
          route(revised, "Fall 2025 and after", "Full-time double major", yearRefs(1, [regular, revised, regular, regular])),
          route(regular + "--fall-2024", "Fall 2024", "Full-time double major", ["history-politics-fall-2024-second-year", ...yearRefs(3, [regular, regular], 5)]),
        ],
      };
    }
    case "history": {
      const regular = "full-time-four-year-program";
      const coOp = "full-time-five-year-co-op-program";
      const coOpYears = yearRefs(5, [coOp, coOp, coOp, coOp]);
      return { routes: [
        route(regular, null, "Full-time regular", yearRefs(1, [regular, regular, regular, regular])),
        route(coOp, "Fall 2025 and after", "Full-time co-op", coOpYears),
        route(coOp + "--before-fall-2025", "Before Fall 2025", "Full-time co-op", coOpYears.slice(1)),
      ] };
    }
    case "creative-industries": {
      const older = "full-time-four-year-program-for-students-admitted-fall-2023-to-fall-2024--fall-2024-before";
      const current = "full-time-four-year-program-for-students-admitted-fall-2025-and-after";
      const revision = current + "--fall-2025-after";
      const legacySource = archive(2025) + "programs/fcad/creative_industries/";
      const advising = "https://www.torontomu.ca/creativeindustries/academic-advising/degree-planning/";
      const late = yearRefs(1, [older, older], 5);
      return {
        supplements: [2024, 2023].map((year) => {
          const selections = [
            referenceChoice("One Module A course from Creative-Content Modules Table II", 1, legacySource + "table_ii/", "Use the section explicitly covering Fall 2022–2024 admits."),
            referenceChoice("One lower-level Liberal Studies course from the applicable Table A", 1, advising, "Confirm the applicable archived Table A with TMU."),
          ];
          return {
            id: `creative-industries-first-year-${year}`, period: firstYear, source: advising,
            terms: [
              archiveTerm(1, ["CRI 100", "BSM 100", "PLX 111"], [], selections),
              archiveTerm(2, ["CRI 200", "BSM 200", "CMN 210"], [], selections),
            ],
          };
        }).concat({
          id: "creative-industries-legacy-second-year", period: secondYear, termNumbers: [3, 4], source: legacySource,
          qualifiers: ["The department confirms the same second-year requirements for Fall 2023 and Fall 2024 admits. CRI 400 and CRI 600 have retired. Contact Creative Industries academic advising if you need either requirement."],
          groupedTerm: archiveTerm(null, ["CRI 300", "CRI 400", "CRI 600", "MKT 100"], [], [
            archivedTableChoice("Four courses from archived Creative-Content Modules Table II", 4, legacySource + "table_ii/"),
            archivedTableChoice("One lower-level Liberal Studies course from archived Table A", 1, archive(2025) + "liberal-studies/table_a/"),
            archivedTableChoice("One upper-level Liberal Studies course from archived Table B", 1, archive(2025) + "liberal-studies/table_b/"),
          ]),
        }),
        routes: [
          route(revision, "Fall 2025 and after", "Full-time", yearRefs(3, [current, revision, revision, revision])),
          ...[2024, 2023].map((year) => route(older + `--${year}`, `Fall ${year}`, "Full-time",
            [`creative-industries-first-year-${year}`, "creative-industries-legacy-second-year", ...late])),
        ],
      };
    }
    case "criminology-and-politics-and-governance-double-major": {
      const regular = "full-time-four-year-program";
      const revised = regular + "--fall-2025-after";
      const current = yearRefs(1, [regular, revised, regular, regular]);
      return { routes: [
        route(revised, "Fall 2025 and after", "Full-time double major", current),
        route(regular + "--fall-2024", "Fall 2024", "Full-time double major",
          ["double-major-legacy-second-year", ...current.slice(2)]),
      ] };
    }
    case "criminology": {
      const regular = "full-time-four-year-program";
      const coOp = "full-time-five-year-co-op-program";
      const revised = coOp + "--fall-2025-after";
      return { routes: [
        route(regular, null, "Full-time regular", yearRefs(1, [regular, regular, regular, regular])),
        route(revised, "Fall 2025 and after", "Full-time co-op", yearRefs(5, [coOp, revised, revised, revised])),
      ] };
    }
    case "economics-and-finance": {
      const legacy = "full-time-four-year-program-for-students-admitted-fall-2024-and-before--fall-2024-before";
      const economicsArchive = archive(2025) + "programs/arts/economics/";
      const liberal = archivedTableChoice("One upper-level Liberal Studies course from archived Table B", 1, archive(2025) + "liberal-studies/table_b/");
      const late = yearRefs(1, [legacy, legacy], 5);
      const tracks = [["full-time-four-year-program", "Full-time regular", 3], ["full-time-five-year-co-op-program", "Full-time co-op", 7]];
      return {
        supplements: [{
          id: "economics-fall-2025-first-year", period: firstYear, termNumbers: [1, 2], source: economicsArchive,
          groupedTerm: archiveTerm(null, ["ECN 101", "ECN 109", "ECN 201", "SSH 105", "SSH 205"], [], [
            archivedTableChoice("Four courses from archived Required Group 1 Table I", 4, economicsArchive + "table_i/"),
            archivedTableChoice("One archived Open Elective", 1, openElectiveRules(2025)),
          ]),
        }, {
          id: "economics-fall-2024-first-year", period: firstYear,
          source: "https://www.torontomu.ca/content/dam/arts/students/undergraduate/new-students/2024-2025_enrollment_worksheets/IEF_Enrollment_Worksheet.pdf#page=1",
          terms: [
            archiveTerm(1, ["ECN 101", "ECN 109", "SSH 105"], []),
            {
              ...archiveTerm(2, ["SSH 205", "ECN 189", "ECN 201"], []),
              curriculum_notes: ["TMU’s Fall 2024 enrolment worksheet places ECN 189 here. The 2025–2026 calendar also lists it in Semester 3 for this cohort. Confirm the transition with TMU if you have not taken it."],
            },
          ].map((term) => ({
            ...term,
            otherBlocks: ["One Table I elective", "One lower-level Liberal Studies course from Table A"].map((text) =>
              referenceChoice(text, 1, "https://www.torontomu.ca/content/dam/arts/students/undergraduate/new-students/2024-2025_enrollment_worksheets/IEF_Enrollment_Worksheet.pdf#page=1", "Follow the Fall 2024 enrolment worksheet.")),
          })),
        }, {
          id: "economics-fall-2024-second-year", period: secondYear, source: economicsArchive,
          terms: [
            { ...archiveTerm(3, ["ECN 129", "ECN 220", "ECN 320"], [], [liberal]),
              curriculum_notes: ["The 2025–2026 calendar lists ECN 189 in this semester. The map shows it once in Semester 2, as listed on the cohort’s enrolment worksheet.", "ECN courses cannot fulfil this upper-level Liberal Studies requirement."] },
            archiveTerm(4, ["ECN 230", "ECN 329", "ECN 301", "ECN 504"], [], [archivedTableChoice("One archived Open Elective", 1, openElectiveRules(2025)), liberal]),
          ],
        }],
        routes: [
          ...tracks.flatMap(([trackKey, label, first]) => {
            const section = trackKey + "-for-students-admitted-fall-2025-and-after";
            const revised = section + "--fall-2026-after";
            const previous = section + "--fall-2025-after";
            const upper = yearRefs(first + 1, [previous, previous, first === 3 ? previous : section], 3);
            return [
              route(revised, "Fall 2026 and after", label, [ref(first, revised, 1), ...upper]),
              route(previous, "Fall 2025", label, ["economics-fall-2025-first-year", ...upper]),
            ];
          }),
          route(legacy + "--2024", "Fall 2024", "Full-time regular", ["economics-fall-2024-first-year", "economics-fall-2024-second-year", ...late]),
          route(legacy, "Before Fall 2024", "Full-time regular", late),
        ],
      };
    }
    case "politics-and-governance-and-sociology-double-major": {
      const regular = "full-time-four-year-program";
      const term = (year, first) => `pog-soc-archive-${year}-terms-${first}`;
      return { routes: [
        route(regular, "Fall 2025 and after", "Full-time double major", yearRefs(1, [regular, regular + "--fall-2025-after", regular, regular])),
        route("pog-soc-fall-2024", "Fall 2024", "Full-time double major", [term(2024, 1), term(2025, 3), ref(3, regular, 5), ref(4, regular, 7)]),
        route("pog-soc-fall-2023", "Fall 2023", "Full-time double major", [term(2023, 1), term(2024, 3), term(2025, 5), ref(4, regular, 7)]),
      ] };
    }
    case "professional-communication": {
      const regular = "full-time-four-year-program-for-students-admitted-";
      const previous = regular + "fall-2025-and-before--fall-2025-before";
      const current = regular + "fall-2026-and-after--fall-2026-after";
      const coOp = "full-time-five-year-co-op-program-for-students-admitted-fall-2026-and-after";
      const revised = coOp + "--fall-2026-after";
      return { routes: [
        route(previous, null, "Full-Time, Four-Year Program (for students admitted Fall 2025 and before) - Fall 2025 before", yearRefs(1, Array(3).fill(previous), 3)),
        route(current, null, "Full-Time, Four-Year Program (for students admitted Fall 2026 and after) - Fall 2026 after", yearRefs(4, Array(4).fill(current))),
        route(revised, "Fall 2026 and after", "Full-time co-op", yearRefs(8, [revised, coOp, revised, revised])),
      ] };
    }
    case "philosophy": {
      const regular = "full-time-four-year-program";
      const coOp = "full-time-five-year-co-op-program";
      const revised = "--fall-2023-after";
      const legacy = "--fall-2022-before";
      const first = "philosophy-legacy-first-year-1";
      const oldYear = archive(2023);
      const senate = "https://www.torontomu.ca/content/dam/senate/senate-meetings/reports/ASCReports/2021-2022/June_7_2022.pdf#page=54";
      const legacyLabel = "Fall 2022 / Winter 2023";
      return {
        supplements: [{
          id: "philosophy-legacy-coop-second-year", source: oldYear + "programs/arts/philosophy/", period: secondYear, termNumbers: [3, 4],
          qualifiers: ["Co-op Years 2–3. Take SSH 104 before WKT 150 in Year 2 Winter. WKT 250 precedes Semester 4, and WKT 350 follows it.",
            "The launch curriculum publishes these requirements jointly. The 2024–2025 archive places PHL 503, three Table II courses and one lower-level Liberal Studies course in Winter Semester 4. It does not separately publish the full Semester 3 list for this intake."],
          groupedTerm: archiveTerm(null, ["PHL 503", "PHL 708", "SSH 301", "SSH 104"], [
            linked("TMU co-op launch curriculum", senate),
            linked("Archived Winter Semester 4", archive(2024) + "programs/arts/philosophy/"),
          ], [
            referenceChoice("CORE ELECTIVES: Four courses from Table II", 4, oldYear + "programs/arts/philosophy/table_ii/",
              "Legacy Table II requires thirteen courses in total, including at least six advanced courses. Courses used for another degree requirement cannot count again."),
            referenceChoice("LIBERAL STUDIES: Two lower-level courses", 2, oldYear + "liberal-studies/table_a/", "Confirm the archived Table A rules. Philosophy courses do not count as Liberal Studies for this program."),
            { kind: "curriculum_note", text: "SSH 104 fulfils the published elective slot and requires departmental approval before the placement." },
          ]),
        }],
        routes: [
          route(regular, "Fall 2023 and after", "Full-time regular", [...yearRefs(1, Array(3).fill(regular)), ref(4, regular + revised, 7)]),
          route(regular + legacy, legacyLabel, "Full-time regular", [first, "philosophy-legacy-regular-second-year-1", "philosophy-legacy-regular-third-year-1", "philosophy-legacy-regular-final-year-1"]),
          route(coOp, "Fall 2023 and after", "Full-time co-op", [ref(5, coOp, 1), ref(6, coOp, 3), ref(7, coOp + "-3rd-4th-semester" + revised, 5), ref(9, coOp + revised, 7)]),
          route(coOp + legacy, legacyLabel, "Full-time co-op", [first, "philosophy-legacy-coop-second-year", "philosophy-legacy-coop-third-year-1", ref(8, coOp + "-3rd-4th-semester" + legacy, 7)]),
        ],
      };
    }
    case "language-and-intercultural-relations": {
      const old = "-for-students-admitted-fall-2025-and-before";
      const current = "-for-students-admitted-fall-2026-and-after";
      const regular = "full-time-four-year-program";
      const coOp = "full-time-five-year-co-op-program";
      const regularOld = regular + old + "--fall-2025-before";
      const coOpOld = coOp + old;
      return { routes: [
        route(regularOld, null, "Full-Time, Four-Year Program (for students admitted Fall 2025 and before) - Fall 2025 before",
          yearRefs(1, Array(3).fill(regularOld), 3)),
        route(regular + current, null, "Full-Time, Four-Year Program (for students admitted Fall 2026 and after)",
          yearRefs(4, Array(4).fill(regular + current))),
        route(coOpOld, "Fall 2025", "Full-time co-op", ["language-coop-2025-year-1-1", ref(8, coOpOld, 3),
          ...yearRefs(9, Array(2).fill(coOpOld + "--fall-2025-before"), 5)]),
        route(coOp + current, "Fall 2026 and after", "Full-time co-op", yearRefs(11, Array(4).fill(coOp + current))),
      ] };
    }
    case "new-media": {
      const legacy = "full-time-four-year-program-for-students-admitted-fall-2025-and-before";
      const revised = legacy + "--fall-2025-before";
      const current = "full-time-four-year-program-for-students-admitted-fall-2026-and-after--fall-2026-after";
      const term = (year, first) => `new-media-archive-${year}-terms-${first}-1`;
      return { routes: [
        route(revised, "Fall 2025", "Full-time", [term(2025, 1), ref(1, revised, 3), ref(3, revised, 5), ref(4, revised, 7)]),
        route(legacy + "--fall-2024-before", "Fall 2024", "Full-time", [term(2024, 1), term(2025, 3), ref(2, legacy + "--fall-2024-before", 5), ref(4, revised, 7)]),
        route("new-media-fall-2023", "Fall 2023", "Full-time", [term(2023, 1), term(2024, 3), term(2025, 5), ref(4, revised, 7)]),
        route("new-media-fall-2022", "Fall 2022", "Full-time", [term(2022, 1), term(2023, 3), term(2024, 5), term(2025, 7)]),
        route(current, null, "Full-Time, Four-Year Program (for students admitted Fall 2026 and after) - Fall 2026 after",
          yearRefs(5, Array(4).fill(current))),
      ] };
    }
    case "hospitality-and-tourism-management": {
      const current = "-for-students-admitted-fall-2024-and-after";
      const earlier = "-for-students-admitted-fall-2023-and-earlier--fall-2023-before";
      const regular = "full-time-four-year-program";
      const coOp = "full-time-five-year-co-op-program";
      const from2024 = (track, first, label) => {
        const key = track + current;
        return route(key, "Fall 2024 and after", label, yearRefs(first, [key, key, key + "--fall-2024-after", key + "--fall-2024-after"]));
      };
      return { routes: [
        from2024(regular, 2, "Full-time regular"),
        from2024(coOp, 8, "Full-time co-op"),
        route(regular + earlier, "Fall 2023 and earlier", "Full-time regular", [ref(1, regular + earlier, 7)]),
        route(coOp + earlier, "Fall 2023 and earlier", "Full-time co-op", [ref(6, coOp + earlier, 5), ref(7, coOp + earlier, 7)]),
      ] };
    }
    case "image-arts": {
      const oldPhoto = "full-time-four-year-program-photography-media-arts-for-students-admitted-fall-2024-and-before";
      const photo = "full-time-four-year-program-photography-media-arts-for-students-admitted-fall-2025-and-after";
      const oldFilm = "full-time-four-year-program-film-for-students-admitted-fall-2025-and-before";
      const film = "full-time-four-year-program-film-for-students-admitted-fall-2026-and-after--fall-2026-after";
      const photoArchive = (year) => archive(year) + "programs/fcad/image_arts/";
      // The archives publish the same grouped course codes with year-specific table links.
      const archivedPeriod = (cohort, year, period, first, required, otherBlocks) => ({
        id: `photo-fall-${cohort}-terms-${first}-${first + 1}`, source: photoArchive(year), period,
        termNumbers: [first, first + 1], groupedTerm: archiveTerm(null, required, [], otherBlocks),
      });
      const core = (year, condition) => referenceChoice("CORE ELECTIVE: One course from Table I", 1, photoArchive(year) + "table_i/", condition);
      const liberal = (year, table) => archivedTableChoice("LIBERAL STUDIES: Two courses", 2, archive(year) + `liberal-studies/table_${table}/`);
      const open = (year) => archivedTableChoice("OPEN ELECTIVE: One Open Elective", 1, openElectiveRules(year));
      const cohorts = [2024, 2023, 2022].map((year) => {
        const supplements = [
          archivedPeriod(year, year, firstYear, 1,
            ["MPC 101", "MPC 103", "MPC 201", "MPC 203", "MPS 106", "MPS 107", "MPS 206", "MPS 207"], [liberal(year, "a")]),
          archivedPeriod(year, year + 1, secondYear, 3,
            ["MPC 125", "MPC 225", "MPS 301", "MPS 306", "MPS 307", "MPS 308", "MPS 407", "MPS 408"],
            [core(year + 1, "Use the archived second-year requirement and table for your cohort."), open(year + 1)]),
          ...(year === 2024 ? [] : [archivedPeriod(year, year + 2, thirdYear, 5,
            ["MPS 401", "MPS 406", "MPS 506", "MPS 507", "MPS 606", "MPS 607"], [
              core(year + 2, "The curriculum lists one Table I choice here. Table I specifies three across Semesters 5–8. Confirm the additional course with TMU."),
              open(year + 2), liberal(year + 2, "b"),
            ])]),
          ...(year === 2022 ? [archivedPeriod(year, 2025, "7th & 8th Semester", 7,
            ["MPS 420", "MPS 430", "MPS 701", "MPS 801"], [
              core(2025, "The curriculum lists one Table I choice here. Table I specifies three across Semesters 5–8. Confirm the additional course with TMU."),
              open(2025), liberal(2025, "b"),
              { kind: "curriculum_note", text: "MPS 420 and MPS 430 each have a GPA weight and course count of 2.00." },
            ])] : []),
        ];
        return { supplements, path: route(`photography-fall-${year}`, `Fall ${year}`, "Photography Media Arts", [
          ...supplements.map(({ id }) => id),
          ...(year === 2024 ? [ref(8, oldPhoto, 5)] : []),
          ...(year === 2022 ? [] : [ref(9, oldPhoto + "--fall-2024-before", 7)]),
        ]) };
      });
      return {
        supplements: cohorts.flatMap(({ supplements }) => supplements),
        routes: [
          route(oldFilm, null, "Full-Time, Four Year Program, Film (for students admitted Fall 2025 and before)", yearRefs(1, Array(3).fill(oldFilm), 3)),
          route(film, null, "Full-Time, Four Year Program, Film (for students admitted Fall 2026 and after) - Fall 2026 after", yearRefs(4, Array(4).fill(film))),
          route(photo, "Fall 2025 and after", "Photography Media Arts", yearRefs(10, [photo, ...Array(3).fill(photo + "--fall-2025-after")])),
          ...cohorts.map(({ path }) => path),
        ],
      };
    }
    case "business-technology-management": {
      const regular = "full-time-four-year-program";
      const coOp = "full-time-five-year-co-op-program";
      const partTime = "part-time-first-year-entry-program";
      const degree = "full-time-degree-completion";
      const partTimeDegree = "part-time-degree-completion--fall-2026-specific";
      const firstYearRoutes = [[regular, "Full-time, four-year", 1], [coOp, "Full-time, five-year co-op", 7]]
        .flatMap(([key, track, first]) => {
          const start = ref(first, key, 1);
          const end = ref(first + 5, key, 7);
          const revised = key + "--fall-2026-after";
          const previous = key + "--fall-2025-before";
          return [
            route(revised, "Fall 2026 and after", track, [start, ref(first + 2, revised, 3), ref(first + 4, revised, 5), end]),
            route(previous, "Fall 2025", track, [start, ref(first + 1, previous, 3), ref(first + 3, previous, 5), end]),
            route(key, "Before Fall 2025", track, [start, end]),
          ];
        });
      return { routes: [
        ...firstYearRoutes,
        route(partTime + "--fall-2026-specific", "Fall 2026", "Part-time, first-year entry",
          [ref(13, partTime, 1), ...yearRefs(14, [partTime + "--fall-2026-specific", partTime + "--fall-2026-specific"], 3), ref(16, partTime, 7)]),
        route(partTime + "--fall-2025", "Fall 2025", "Part-time, first-year entry",
          [1, 2, 3, 4].map((index) => `btm-part-time-fall-2025-${index}`)),
        route(partTime, "Other cohorts", "Part-time, first-year entry", [ref(13, partTime, 1), ref(16, partTime, 7)]),
        route(degree + "--fall-2026-after", "Fall 2026 and after", "Full-time, degree completion",
          [ref(17, degree, 1), ref(19, degree + "--fall-2026-after", 3)], 4),
        ...[2025, 2024].map((year) => route(degree + `--fall-${year}`, `Fall ${year}`, "Full-time, degree completion",
          [`btm-degree-completion-fall-${year}-1`, ref(18, degree + "--fall-2025-before", 3)], 4)),
        ...Array.from({ length: 14 }, (_, index) => 2023 - index).map((year) =>
          route(degree + `--fall-${year}`, `Fall ${year}`, "Full-time, degree completion",
            [`btm-legacy-degree-${year}-year-1-1`, `btm-legacy-degree-${year}-year-2-1`], 4)),
        route(partTimeDegree, "Fall 2026", "Part-time, degree completion", yearRefs(20, [partTimeDegree, partTimeDegree]), 4),
      ] };
    }
    case "nutrition-and-food": {
      const regular = "full-time-four-year-program";
      const current = regular + "--fall-2023-after";
      const shared = yearRefs(1, [regular, regular, regular]);
      return { routes: [
        route(current, "Fall 2023 and after", "Full-time", [...shared, ref(4, current, 7)]),
        route(regular, "Before Fall 2023", "Full-time", shared),
      ] };
    }
    case "professional-music": {
      const legacy = "full-time-four-year-program-for-students-admitted-fall-2024-and-earlier--fall-2024-before";
      const section = "full-time-four-year-program-for-students-admitted-fall-2025-and-after";
      const current = section + "--fall-2025-after";
      return { routes: [
        route(current, "Fall 2025 and after", "Full-time", yearRefs(3, [section, current, current, current])),
        route(legacy, "Fall 2024 and earlier", "Full-time", yearRefs(1, [legacy, legacy], 5)),
      ] };
    }
    case "performance-acting-dance-design-and-production": {
      const tracks = [["acting", "Acting"], ["dance", "Dance"], ["design-and-production", "Design and Production"]];
      const current = tracks.map(([slug, label], index) => {
        const section = `full-time-four-year-program-performance-${slug}-for-students-admitted-fall-2025-and-after`;
        const revised = section + "--fall-2025-after";
        return route(revised, "Fall 2025 and after", label, yearRefs(5 + index * 4, [section, revised, revised, revised]));
      });
      const legacy = [["acting-dance", "Acting / Dance"], ["production", "Performance Production"]].map(([slug, label], index) => {
        const key = `full-time-four-year-program-performance-${slug}-for-students-admitted-fall-2024-and-before--fall-2024-before`;
        return route(key, "Fall 2024 and earlier", label, yearRefs(1 + index * 2, [key, key], 5));
      });
      return { routes: [...current, ...legacy] };
    }
    case "media-production": {
      const legacy = "full-time-four-year-program-for-students-admitted-fall-2025-and-before";
      const section = "full-time-four-year-program-for-students-admitted-fall-2026-and-after";
      const current = section + "--fall-2026-after";
      return { routes: [
        route(section, "Fall 2026 and after", "Full-time", yearRefs(4, [current, current, section, section])),
        route(legacy, "Fall 2025 and earlier", "Full-time", yearRefs(1, [legacy + "--fall-2025-before", legacy, legacy], 3)),
      ] };
    }
    case "medical-physics": {
      const legacy = "full-time-four-year-program-and-five-year-co-op-program-for-students-admitted-fall-2025-and-before";
      const current = "full-time-four-year-program-and-full-time-five-year-co-op-program-for-students-admitted-fall-2026-and-after";
      return { routes: [
        route(current, "Fall 2026 and after", fullTime, yearRefs(4, [current, current, current + "--fall-2026-after", current])),
        route(legacy, "Fall 2025 and earlier", fullTime, yearRefs(1, [legacy + "--fall-2025-before", legacy + "--fall-2025-before", legacy], 3)),
      ] };
    }
    default:
      return null;
  }
}

function route(key, cohort, track, segments, lastTerm = 8) {
  return { key, cohort, track, segments, lastTerm };
}

export function assembleCurriculumPaths(program, review) {
  const sequences = new Map(program.sequences.map((sequence) => [sequence.id, sequence]));
  const terms = program.structured_requirements.children.flatMap((path) => path.children);
  const used = new Set();
  const paths = review.routes.map(({ key, cohort, track, segments, lastTerm = 8 }) => {
    const covered = new Set();
    const termIds = [];
    for (const segment of segments) {
      const id = typeof segment === "string" ? segment : `${program.id}-${segment.id}`;
      const sequence = sequences.get(id);
      assert.ok(sequence, `${program.id}: missing reviewed curriculum segment ${id}`);
      if (typeof segment !== "string") {
        assert.equal(sequence.path_key, segment.path, `${id}: official route context changed`);
        assert.equal(sequence.term_numbers[0], segment.firstTerm, `${id}: academic period changed`);
      }
      used.add(id);
      const selected = terms.filter((term) => term.placement.source_sequence_id === id);
      assert.ok(selected.length, `${id}: reviewed segment has no structured terms`);
      for (const term of selected) {
        const numbers = typeof term.placement.term === "number" ? [term.placement.term] : sequence.term_numbers;
        for (const number of numbers) {
          assert.ok(!covered.has(number) && number > Math.max(0, ...covered), `${program.id}/${key}: overlapping or unordered semester ${number}`);
          covered.add(number);
        }
        termIds.push(term.id);
      }
    }
    return {
      key, cohort, track, label: [track, cohort].filter(Boolean).join(" · "), term_ids: termIds,
      missing_terms: Array.from({ length: lastTerm }, (_, index) => index + 1).filter((term) => !covered.has(term)),
    };
  });
  assert.deepEqual(used, new Set(sequences.keys()), `${program.id}: a collected curriculum segment is unreviewed`);
  assert.equal(new Set(paths.map(({ key }) => key)).size, paths.length, `${program.id}: duplicate route identity`);
  return paths;
}
