export function createCoursePlacementState() {
  return {};
}

function exactOrigin(origin) {
  if (!origin?.semesterKey || !origin?.occurrenceId || !origin?.definitionId) return null;
  return {
    semesterKey: origin.semesterKey,
    ...(origin.semesterLabel ? { semesterLabel: origin.semesterLabel } : {}),
    occurrenceId: origin.occurrenceId,
    definitionId: origin.definitionId,
    renderId: origin.renderId ?? origin.occurrenceId,
    sourceKind: origin.sourceKind ?? "fixed",
  };
}

export function placeCourse({ placements = {}, code, destinationSemesterKey, officialOrigins = [], catalogueCodes, prerequisiteStatus = "none", manualCheckAcknowledged = false }) {
  if (typeof code !== "string" || !catalogueCodes?.has(code) || typeof destinationSemesterKey !== "string" || !destinationSemesterKey) {
    return { status: "invalid_course", placements, message: "This exact course could not be verified in the current catalogue." };
  }
  if (prerequisiteStatus === "unmet") {
    return { status: "prerequisites_unmet", placements, message: "This course cannot be placed because its known prerequisites are not met." };
  }
  if (prerequisiteStatus === "manual_check" && !manualCheckAcknowledged) {
    return { status: "confirmation_required", placements, message: "Some requirements for this course must be checked manually before placing it." };
  }

  const existing = placements[code];
  if (existing) {
    return {
      status: "placed",
      placements: { ...placements, [code]: { ...existing, destinationSemesterKey, manualCheckAcknowledged: existing.manualCheckAcknowledged || manualCheckAcknowledged } },
    };
  }

  const origins = officialOrigins.map(exactOrigin).filter(Boolean);
  if (origins.length > 1) {
    return { status: "ambiguous_origin", placements, message: "This course is connected to multiple active requirements, so its original placement cannot be determined safely." };
  }
  const origin = origins[0];
  const placement = {
    code,
    destinationSemesterKey,
    kind: origin ? "moved" : "extra",
    ...(origin ? { origin } : {}),
    manualCheckAcknowledged: prerequisiteStatus === "manual_check" && manualCheckAcknowledged,
  };
  return { status: "placed", placements: { ...placements, [code]: placement } };
}

export function removeCoursePlacement(placements = {}, code) {
  if (!placements[code]) return placements;
  const next = { ...placements };
  delete next[code];
  return next;
}

export function attachPlacementToOfficialOrigin(placements = {}, code, origin) {
  const existing = placements[code];
  const normalized = exactOrigin(origin);
  if (!existing || !normalized) return placements;
  return { ...placements, [code]: { ...existing, kind: "moved", origin: normalized } };
}

export function detachPlacementFromOfficialOrigin(placements = {}, code) {
  const existing = placements[code];
  if (!existing?.origin) return placements;
  const extra = { ...existing };
  delete extra.origin;
  return { ...placements, [code]: { ...extra, kind: "extra" } };
}

export function buildActivePlanProjection({ officialCourses = [], legacyCourses = [], placements = {} } = {}) {
  const originsByCode = new Map();
  for (const origin of [...officialCourses, ...legacyCourses]) {
    if (!origin?.code) continue;
    const origins = originsByCode.get(origin.code) ?? [];
    origins.push(origin);
    originsByCode.set(origin.code, origins);
  }

  const visible = [];
  const conflicts = [];
  for (const [code, origins] of originsByCode) {
    const placement = placements[code];
    if (origins.length > 1) conflicts.push({ code, origins, reason: "multiple_official_origins" });
    if (placement) {
      visible.push({ ...placement, semesterKey: placement.destinationSemesterKey, official: placement.kind === "moved" });
    } else {
      visible.push({ ...origins[0], official: true, kind: origins[0].sourceKind ?? "fixed" });
    }
  }
  for (const placement of Object.values(placements)) {
    if (!originsByCode.has(placement.code)) visible.push({ ...placement, semesterKey: placement.destinationSemesterKey, official: false });
  }
  return { visible, originsByCode, conflicts };
}

export function prunePlacementsForPath(placements = {}, { validSemesterKeys = new Set(), semesterKeyMap = new Map(), nextOfficialOrigins = [], prerequisiteStatuses = new Map() } = {}) {
  const next = {};
  for (const [code, placement] of Object.entries(placements)) {
    const destinationSemesterKey = validSemesterKeys.has(placement.destinationSemesterKey) ? placement.destinationSemesterKey : semesterKeyMap.get(placement.destinationSemesterKey);
    if (!destinationSemesterKey || prerequisiteStatuses.get(code) === "unmet") continue;
    if (placement.kind !== "moved") { next[code] = { ...placement, destinationSemesterKey }; continue; }
    const exact = nextOfficialOrigins.filter((origin) => origin.code === code && origin.occurrenceId === placement.origin?.occurrenceId);
    const sameDefinition = nextOfficialOrigins.filter((origin) => origin.code === code && origin.definitionId === placement.origin?.definitionId);
    const origin = exact.length === 1 ? exact[0] : sameDefinition.length === 1 ? sameDefinition[0] : null;
    if (!origin) continue;
    next[code] = { ...placement, destinationSemesterKey, origin: exactOrigin(origin) };
  }
  return next;
}
