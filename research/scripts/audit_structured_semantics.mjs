import { readFile, writeFile } from "node:fs/promises";
import { buildStructuredUiReadinessReport, validateStructuredUiReadiness } from "./validate_structured_ui_readiness.mjs";

const root = new URL("../../", import.meta.url);
const dataset = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
const catalogue = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
validateStructuredUiReadiness(dataset, new Set(catalogue.courses.map((course) => course.code)));
const report = buildStructuredUiReadinessReport(dataset);
await writeFile(new URL("research/phase-4c/structured-ui-readiness-report.json", root), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
