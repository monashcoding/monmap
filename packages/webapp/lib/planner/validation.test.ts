import { test } from "node:test"
import assert from "node:assert/strict"

import { buildTransitions } from "./transitions.ts"
import {
  isOfferedInPeriod,
  keyFor,
  offeringIssue,
  validatePlan,
  validateUnitInSlot,
} from "./validation.ts"
import {
  coreq,
  NO_TRANSITIONS,
  offering,
  offeringMap,
  planState,
  prereq,
  prereqAny,
  prohibition,
  unit,
  unitMap,
} from "./test-fixtures.ts"
import type { PlannerOffering, PlannerUnit, RequisiteBlock } from "./types.ts"

test("isOfferedInPeriod: matches on periodKind", () => {
  const offerings = [offering("FIT1045", "S1"), offering("FIT1045", "S2")]
  assert.equal(isOfferedInPeriod(offerings, "S1"), true)
  assert.equal(isOfferedInPeriod(offerings, "SUMMER_A"), false)
})

test("validateUnitInSlot: flags 'not offered' when period has no offering", () => {
  const v = validateUnitInSlot({
    unit: unit("FIT1045"),
    slotKind: "SUMMER_A",
    yearIndex: 0,
    slotIndex: 0,
    completedBefore: new Set(),
    concurrentWith: new Set(),
    allPlannedCodes: new Set(),
    offerings: [offering("FIT1045", "S1")],
    requisites: [],
    slotCreditLoad: 6,
    slotYear: 2026,
  })
  assert.equal(v.errors.length, 1)
  assert.equal(v.errors[0].kind, "not_offered_in_period")
})

test("validateUnitInSlot: future-year 'not offered' is a warning, not an error", () => {
  // Same slot mismatch as above, but the slot represents 2027 while
  // the unit data we loaded is from the 2026 handbook (the latest
  // published). Period mismatch is a stale-data forecast, not a hard
  // fact — downgrade to amber and surface the year gap in the message.
  const v = validateUnitInSlot({
    unit: unit("FIT1045", { year: "2026" }),
    slotKind: "SUMMER_A",
    yearIndex: 0,
    slotIndex: 0,
    completedBefore: new Set(),
    concurrentWith: new Set(),
    allPlannedCodes: new Set(),
    offerings: [offering("FIT1045", "S1")],
    requisites: [],
    slotCreditLoad: 6,
    slotYear: 2027,
  })
  assert.equal(v.errors.length, 0)
  assert.equal(v.warnings.length, 1)
  assert.equal(v.warnings[0].kind, "not_offered_in_period")
  assert.match(v.warnings[0].message, /2026 handbook/)
  assert.match(v.warnings[0].message, /2027 offerings may differ/)
})

test("validateUnitInSlot: matching slotYear keeps not-offered as a hard error", () => {
  // Slot represents 2026 and we loaded the 2026 handbook for it — no
  // stale-data excuse, so a period mismatch is a real blocker (red).
  const v = validateUnitInSlot({
    unit: unit("FIT1045", { year: "2026" }),
    slotKind: "SUMMER_A",
    yearIndex: 0,
    slotIndex: 0,
    completedBefore: new Set(),
    concurrentWith: new Set(),
    allPlannedCodes: new Set(),
    offerings: [offering("FIT1045", "S1")],
    requisites: [],
    slotCreditLoad: 6,
    slotYear: 2026,
  })
  assert.equal(v.errors.length, 1)
  assert.equal(v.errors[0].kind, "not_offered_in_period")
  assert.equal(v.warnings.length, 0)
})

test("validateUnitInSlot: term-only schedule is always a warning, never an error", () => {
  // FIT3202-style: every offering classifies as OTHER (Term 1 / Term
  // 3 IBL onboarding). The unit can never match an S1/S2 slot on the
  // grid even when the data is fresh, so it always lands as amber.
  const v = validateUnitInSlot({
    unit: unit("FIT3202"),
    slotKind: "S2",
    yearIndex: 0,
    slotIndex: 1,
    completedBefore: new Set(),
    concurrentWith: new Set(),
    allPlannedCodes: new Set(),
    offerings: [
      { ...offering("FIT3202", "OTHER"), teachingPeriod: "Term 1" },
      { ...offering("FIT3202", "OTHER"), teachingPeriod: "Term 3" },
    ],
    requisites: [],
    slotCreditLoad: 0,
    slotYear: 2026,
  })
  assert.equal(v.errors.length, 0)
  assert.equal(v.warnings.length, 1)
  assert.match(v.warnings[0].message, /own dates/)
  assert.match(v.warnings[0].message, /before or end after Semester 2/)
  assert.doesNotMatch(v.warnings[0].message, /Term \d/)
})

test("validateUnitInSlot: prereq unmet → error lists missing codes", () => {
  const requisites: RequisiteBlock[] = [prereqAny("FIT1008", "FIT1054")]
  const v = validateUnitInSlot({
    unit: unit("FIT2004"),
    slotKind: "S1",
    yearIndex: 1,
    slotIndex: 0,
    completedBefore: new Set(),
    concurrentWith: new Set(),
    allPlannedCodes: new Set(),
    offerings: [offering("FIT2004", "S1")],
    requisites,
    slotCreditLoad: 6,
    slotYear: 2026,
  })
  const prereqErr = v.errors.find((e) => e.kind === "prereq_unmet")
  assert.ok(prereqErr)
  assert.deepEqual(prereqErr.relatedCodes, ["FIT1008", "FIT1054"])
})

test("validateUnitInSlot: coreq satisfied by concurrent unit", () => {
  const requisites: RequisiteBlock[] = [coreq("FIT1045")]
  const v = validateUnitInSlot({
    unit: unit("FIT9999"),
    slotKind: "S1",
    yearIndex: 0,
    slotIndex: 0,
    completedBefore: new Set(),
    concurrentWith: new Set(["FIT1045"]),
    allPlannedCodes: new Set(["FIT1045"]),
    offerings: [offering("FIT9999", "S1")],
    requisites,
    slotCreditLoad: 12,
    slotYear: 2026,
  })
  assert.equal(v.errors.length, 0)
})

test("validateUnitInSlot: prohibition fires when paired unit is anywhere in plan", () => {
  const requisites: RequisiteBlock[] = [prohibition("FIT1045")]
  const v = validateUnitInSlot({
    unit: unit("FIT1053"),
    slotKind: "S1",
    yearIndex: 0,
    slotIndex: 0,
    completedBefore: new Set(),
    concurrentWith: new Set(),
    allPlannedCodes: new Set(["FIT1045"]), // elsewhere in the plan
    offerings: [offering("FIT1053", "S1")],
    requisites,
    slotCreditLoad: 6,
    slotYear: 2026,
  })
  const pe = v.errors.find((e) => e.kind === "prohibition_conflict")
  assert.ok(pe)
  assert.deepEqual(pe.relatedCodes, ["FIT1045"])
})

test("validateUnitInSlot: over-credit-load is a warning, not an error", () => {
  const v = validateUnitInSlot({
    unit: unit("FIT1045"),
    slotKind: "S1",
    yearIndex: 0,
    slotIndex: 0,
    completedBefore: new Set(),
    concurrentWith: new Set(),
    allPlannedCodes: new Set(),
    offerings: [offering("FIT1045", "S1")],
    requisites: [],
    slotCreditLoad: 30,
    slotYear: 2026,
  })
  assert.equal(v.errors.length, 0)
  assert.equal(v.warnings.length, 1)
  assert.equal(v.warnings[0].kind, "over_credit_load")
})

test("validatePlan: units in earlier slots unlock later slots", () => {
  const state = planState([{ S1: ["FIT1045"], S2: ["FIT2004"] }])

  const unitsByCode = new Map<string, PlannerUnit>([
    ["FIT1045", unit("FIT1045")],
    ["FIT2004", unit("FIT2004")],
  ])
  const offeringsByCode = new Map<string, PlannerOffering[]>([
    ["FIT1045", [offering("FIT1045", "S1"), offering("FIT1045", "S2")]],
    ["FIT2004", [offering("FIT2004", "S1"), offering("FIT2004", "S2")]],
  ])
  const requisitesByCode = new Map<string, RequisiteBlock[]>([
    ["FIT2004", [prereqAny("FIT1045")]],
  ])

  const out = validatePlan(
    state,
    unitsByCode,
    offeringsByCode,
    requisitesByCode
  )
  const fit2004 = out.get(keyFor(0, 1, "FIT2004"))
  assert.ok(fit2004)
  assert.equal(fit2004.errors.length, 0)
})

test("validatePlan: full-year twin doesn't double-charge slotCreditLoad", () => {
  // A 12 CP FY unit placed in S1 + S2 alongside three 6 CP units in
  // each semester. With per-slot FY accounting the load is 18 + 6 =
  // 24 = max, no warning. Before the fix the FY contributed its full
  // 12 CP to each half so the load read as 30 and warned in both S1
  // and S2 of every year a FY unit sat in.
  const state = planState([
    { S1: ["A", "B", "C", "FY"], S2: ["D", "E", "F", "FY"] },
  ])
  const units = new Map([
    ...unitMap(["A", "B", "C", "D", "E", "F"]),
    ...unitMap(["FY"], { creditPoints: 12 }),
  ])
  const offerings = offeringMap({
    A: ["S1"],
    B: ["S1"],
    C: ["S1"],
    D: ["S2"],
    E: ["S2"],
    F: ["S2"],
    FY: ["FULL_YEAR"],
  })
  const out = validatePlan(state, units, offerings, new Map())
  const fy0 = out.get(keyFor(0, 0, "FY"))
  const fy1 = out.get(keyFor(0, 1, "FY"))
  assert.ok(fy0 && fy1)
  assert.equal(
    fy0.warnings.find((w) => w.kind === "over_credit_load"),
    undefined
  )
  assert.equal(
    fy1.warnings.find((w) => w.kind === "over_credit_load"),
    undefined
  )
})

test("validatePlan: prereq fails when dependent unit is in same slot (not before)", () => {
  const state = planState([{ S1: ["FIT1045", "FIT2004"] }])
  const out = validatePlan(
    state,
    new Map([
      ["FIT1045", unit("FIT1045")],
      ["FIT2004", unit("FIT2004")],
    ]),
    new Map([
      ["FIT1045", [offering("FIT1045", "S1")]],
      ["FIT2004", [offering("FIT2004", "S1")]],
    ]),
    new Map([["FIT2004", [prereqAny("FIT1045")]]])
  )
  const fit2004 = out.get(keyFor(0, 0, "FIT2004"))
  assert.ok(fit2004)
  assert.ok(fit2004.errors.some((e) => e.kind === "prereq_unmet"))
})

test("validatePlan: not-offered severity tracks loaded-vs-slot year per study year", () => {
  // courseYear 2024 → slot calendar years 2024 / 2025 / 2026 / 2027.
  // Hydration fetches per-year handbook data; this test stubs the
  // result: Y1 has 2024 data, Y2 has 2025 data, Y3 has 2026 data, Y4
  // also got 2026 (handbookYearFor falls back to the latest available
  // when 2027 isn't published). FIT1045 doesn't offer in S1 in any of
  // them. Y1–Y3 should be red (data matches the slot year); only Y4
  // should be amber (slot year 2027 ≠ loaded year 2026).
  const state = planState(
    [
      { S1: ["FIT1045"] },
      { S1: ["FIT1045"] },
      { S1: ["FIT1045"] },
      { S1: ["FIT1045"] },
    ],
    { courseYear: "2024" }
  )

  // Per-slot unit data mimics what use-unit-data-hydration produces:
  // each study-year's slot gets a unit whose `year` is the handbook
  // year that was actually fetched. validatePlan currently looks units
  // up by code, so we model this by varying which year wins on lookup
  // per call — instead we use a Map per slot via a custom resolver.
  // Simpler: assert via separate validatePlan calls, one per "loaded"
  // year, since validatePlan keys offerings/units by code globally.

  // Y4 case: unit loaded from 2026 fallback, slot represents 2027.
  const y4State = { ...state, years: [state.years[3]] }
  const out4 = validatePlan(
    { ...y4State, courseYear: "2027" }, // year 0 = calendar 2027
    new Map([["FIT1045", unit("FIT1045", { year: "2026" })]]),
    new Map([["FIT1045", [offering("FIT1045", "S2")]]]),
    new Map()
  )
  const v4 = out4.get(keyFor(0, 0, "FIT1045"))
  assert.ok(v4)
  assert.equal(v4.errors.length, 0, "stale-year slot should be amber")
  assert.equal(v4.warnings.length, 1)
  assert.equal(v4.warnings[0].kind, "not_offered_in_period")
  assert.match(v4.warnings[0].message, /2026 handbook/)
  assert.match(v4.warnings[0].message, /2027 offerings may differ/)

  // Y2 case: unit loaded from 2025, slot represents 2025 (courseYear
  // 2024 + study year 1). Data matches → red error.
  const y2State = planState([{ S1: [] }, { S1: ["FIT1045"] }], {
    courseYear: "2024",
  })
  const out2 = validatePlan(
    y2State,
    new Map([["FIT1045", unit("FIT1045", { year: "2025" })]]),
    new Map([["FIT1045", [offering("FIT1045", "S2")]]]),
    new Map()
  )
  const v2 = out2.get(keyFor(1, 0, "FIT1045"))
  assert.ok(v2)
  assert.equal(
    v2.errors.length,
    1,
    "year-N slot with matching loaded year should stay red"
  )
  assert.equal(v2.errors[0].kind, "not_offered_in_period")
  assert.equal(v2.warnings.length, 0)
})

test("validatePlan: an equivalent twin satisfies a prereq naming the other (issue #7: FIT1053 → FIT2175 needs FIT1045)", () => {
  const state = planState([{ S1: ["FIT1053"], S2: ["FIT2175"] }])
  const unitsByCode = new Map<string, PlannerUnit>([
    // FIT1053 "Introduction to programming (Advanced)" is the equivalent
    // twin of FIT1045 — completing it should satisfy a FIT1045 prereq.
    ["FIT1053", unit("FIT1053", { equivalents: ["FIT1045"] })],
    ["FIT2175", unit("FIT2175")],
  ])
  const offeringsByCode = new Map<string, PlannerOffering[]>([
    ["FIT1053", [offering("FIT1053", "S1")]],
    ["FIT2175", [offering("FIT2175", "S2")]],
  ])
  const requisitesByCode = new Map<string, RequisiteBlock[]>([
    ["FIT2175", [prereq("FIT1045")]],
  ])
  const out = validatePlan(
    state,
    unitsByCode,
    offeringsByCode,
    requisitesByCode
  )
  const fit2175 = out.get(keyFor(0, 1, "FIT2175"))
  assert.ok(fit2175)
  assert.equal(
    fit2175.errors.find((e) => e.kind === "prereq_unmet"),
    undefined
  )
})

test("validatePlan: a completed unit WITHOUT an equivalence link does not satisfy the prereq (pick-one alternatives stay unmet)", () => {
  // Same shape as above but FIT1053 carries no `equivalents` — proves
  // the expansion is gated on the equivalence link, not on any completed
  // unit, so genuinely different mutually-prohibited units (capstones,
  // alternatives) never cross-satisfy.
  const state = planState([{ S1: ["FIT1053"], S2: ["FIT2175"] }])
  const out = validatePlan(
    state,
    new Map([
      ["FIT1053", unit("FIT1053")],
      ["FIT2175", unit("FIT2175")],
    ]),
    new Map([
      ["FIT1053", [offering("FIT1053", "S1")]],
      ["FIT2175", [offering("FIT2175", "S2")]],
    ]),
    new Map([["FIT2175", [prereq("FIT1045")]]]),
    NO_TRANSITIONS
  )
  const fit2175 = out.get(keyFor(0, 1, "FIT2175"))
  assert.ok(fit2175)
  assert.ok(fit2175.errors.some((e) => e.kind === "prereq_unmet"))
})

test("validatePlan: unknown unit yields an unknown_unit error", () => {
  const state = planState([{ S1: ["ZZZ9999"] }])
  const out = validatePlan(state, new Map(), new Map(), new Map())
  const v = out.get(keyFor(0, 0, "ZZZ9999"))
  assert.ok(v)
  assert.equal(v.errors[0].kind, "unknown_unit")
})

/* ------------------------------------------------------------------ *
 * Advanced standing
 * ------------------------------------------------------------------ */

const prereqOn = (code: string, requires: string) =>
  new Map([[code, [prereqAny(requires)]]])

test("credit: a credited prerequisite satisfies a unit in year 1", () => {
  // The exact complaint: "I got credit for intro to programming from
  // VCE Algorithmics and i cannot make the prereq for fit1008 go away".
  const state = planState([{ S1: ["FIT1008"] }], {
    credit: [{ code: "FIT1045", creditPoints: 6, label: "VCE Algorithmics" }],
  })
  const units = new Map([["FIT1008", unit("FIT1008")]])
  const offerings = new Map([["FIT1008", [offering("FIT1008", "S1")]]])

  const out = validatePlan(
    state,
    units,
    offerings,
    prereqOn("FIT1008", "FIT1045")
  )
  const v = out.get(keyFor(0, 0, "FIT1008"))
  assert.ok(v)
  assert.deepEqual(v.errors, [], "credit counts as completed before year 1")
})

test("credit: a 0cp exemption still satisfies the prerequisite", () => {
  // Specialist Maths exempts ENG1090 without crediting its points.
  const state = planState([{ S1: ["ENG1005"] }], {
    credit: [{ code: "ENG1090", creditPoints: 0, label: "Specialist Maths" }],
  })
  const units = new Map([["ENG1005", unit("ENG1005")]])
  const offerings = new Map([["ENG1005", [offering("ENG1005", "S1")]]])

  const out = validatePlan(
    state,
    units,
    offerings,
    prereqOn("ENG1005", "ENG1090")
  )
  assert.deepEqual(out.get(keyFor(0, 0, "ENG1005"))?.errors, [])
})

test("credit: without the credit the same plan still errors", () => {
  // Guards the test above against passing for the wrong reason.
  const state = planState([{ S1: ["FIT1008"] }])
  const units = new Map([["FIT1008", unit("FIT1008")]])
  const offerings = new Map([["FIT1008", [offering("FIT1008", "S1")]]])

  const out = validatePlan(
    state,
    units,
    offerings,
    prereqOn("FIT1008", "FIT1045")
  )
  assert.equal(
    out.get(keyFor(0, 0, "FIT1008"))!.errors[0]?.kind,
    "prereq_unmet"
  )
})

test("credit: an equivalent twin held as credit satisfies the prerequisite", () => {
  // Credit for the advanced twin FIT1053 must satisfy a prereq naming
  // FIT1045, exactly as taking it would.
  const state = planState([{ S1: ["FIT1008"] }], {
    credit: [{ code: "FIT1053", creditPoints: 6 }],
  })
  const units = new Map([
    ["FIT1008", unit("FIT1008")],
    ["FIT1053", unit("FIT1053", { equivalents: ["FIT1045"] })],
  ])
  const offerings = new Map([["FIT1008", [offering("FIT1008", "S1")]]])

  const out = validatePlan(
    state,
    units,
    offerings,
    prereqOn("FIT1008", "FIT1045")
  )
  assert.deepEqual(out.get(keyFor(0, 0, "FIT1008"))!.errors, [])
})

test("credit: a credited unit still trips a prohibition", () => {
  // Credit is a literal enrolment for prohibition purposes — holding
  // credit for a unit conflicts with its twin just as taking it would.
  const state = planState([{ S1: ["FIT1053"] }], {
    credit: [{ code: "FIT1045", creditPoints: 6 }],
  })
  const units = new Map([["FIT1053", unit("FIT1053")]])
  const offerings = new Map([["FIT1053", [offering("FIT1053", "S1")]]])
  const requisites = new Map<string, RequisiteBlock[]>([
    ["FIT1053", [prohibition("FIT1045")]],
  ])

  const out = validatePlan(state, units, offerings, requisites)
  assert.equal(
    out.get(keyFor(0, 0, "FIT1053"))!.errors[0]?.kind,
    "prohibition_conflict"
  )
})

/* ------------------------------------------------------------------ *
 * One-directional prohibitions
 * ------------------------------------------------------------------ */

test("validatePlan: a one-directional prohibition flags BOTH units", () => {
  // Real 2026 shape: ATS2146 prohibits ATS3146, and ATS3146 says
  // nothing back — 1,557 of the corpus's 3,041 prohibition edges are
  // one-directional like this. Reported as: "when i put ats 3146 and
  // ats 2146 only 2146 showed a prohibition but 3146 didnt".
  const state = planState([{ S1: ["ATS2146", "ATS3146"] }], {
    courseCode: "A2000",
  })
  const units = new Map([
    ["ATS2146", unit("ATS2146")],
    ["ATS3146", unit("ATS3146")],
  ])
  const offerings = new Map([
    ["ATS2146", [offering("ATS2146", "S1")]],
    ["ATS3146", [offering("ATS3146", "S1")]],
  ])
  const requisites = new Map<string, RequisiteBlock[]>([
    ["ATS2146", [prohibition("ATS3146")]],
    // ATS3146 has no requisites at all — the asymmetry.
  ])

  const out = validatePlan(state, units, offerings, requisites)
  const a = out.get(keyFor(0, 0, "ATS2146"))!
  const b = out.get(keyFor(0, 0, "ATS3146"))!
  assert.equal(a.errors[0]?.kind, "prohibition_conflict", "the naming unit")
  assert.equal(b.errors[0]?.kind, "prohibition_conflict", "the named unit")
  assert.deepEqual(a.errors[0]?.relatedCodes, ["ATS3146"])
  assert.deepEqual(b.errors[0]?.relatedCodes, ["ATS2146"])
})

test("validatePlan: a mutual prohibition reports once per unit, not twice", () => {
  // Both directions recorded. Each card should still show a single
  // merged error naming the other unit.
  const state = planState([{ S1: ["FIT1045", "FIT1053"] }])
  const units = new Map([
    ["FIT1045", unit("FIT1045")],
    ["FIT1053", unit("FIT1053")],
  ])
  const offerings = new Map([
    ["FIT1045", [offering("FIT1045", "S1")]],
    ["FIT1053", [offering("FIT1053", "S1")]],
  ])
  const requisites = new Map([
    ["FIT1045", [prohibition("FIT1053")]],
    ["FIT1053", [prohibition("FIT1045")]],
  ])

  const out = validatePlan(state, units, offerings, requisites)
  const a = out.get(keyFor(0, 0, "FIT1045"))!
  assert.equal(a.errors.length, 1, "one merged error, not one per direction")
  assert.deepEqual(a.errors[0]?.relatedCodes, ["FIT1053"])
})

test("validatePlan: a prohibited unit that isn't on the plan is ignored", () => {
  const state = planState([{ S1: ["ATS2146"] }], { courseCode: "A2000" })
  const units = new Map([["ATS2146", unit("ATS2146")]])
  const offerings = new Map([["ATS2146", [offering("ATS2146", "S1")]]])
  const requisites = new Map<string, RequisiteBlock[]>([
    ["ATS2146", [prohibition("ATS3146")]],
  ])
  const out = validatePlan(state, units, offerings, requisites)
  assert.deepEqual(out.get(keyFor(0, 0, "ATS2146"))!.errors, [])
})

test("validatePlan: credit prohibits a placed unit from the reverse direction", () => {
  // The interaction the two features create together, which neither
  // covered alone: the student holds *credit* for ATS2146, which
  // prohibits ATS3146 and is not named back by it. ATS2146 never
  // occupies a slot, so it has no card of its own — the conflict can
  // only surface on ATS3146, and only via the reverse index.
  const state = planState([{ S1: ["ATS3146"] }], {
    courseCode: "A2000",
    credit: [{ code: "ATS2146", creditPoints: 6, label: "transfer" }],
  })
  const units = new Map([
    ["ATS2146", unit("ATS2146")],
    ["ATS3146", unit("ATS3146")],
  ])
  const offerings = new Map([["ATS3146", [offering("ATS3146", "S1")]]])
  const requisites = new Map<string, RequisiteBlock[]>([
    ["ATS2146", [prohibition("ATS3146")]],
  ])

  const out = validatePlan(state, units, offerings, requisites)
  const v = out.get(keyFor(0, 0, "ATS3146"))!
  assert.equal(v.errors[0]?.kind, "prohibition_conflict")
  assert.deepEqual(v.errors[0]?.relatedCodes, ["ATS2146"])
})

test("validatePlan: an earlier-year fallback unit's period mismatch is a warning", () => {
  // 2027 has no ENG1005 page; E3001 2027 links the 2026 one, so the
  // server returns the 2026 unit marked `fallbackFor: "2027"`. Its 2026
  // offerings are a forecast for 2027, not a fact.
  const state = planState([{ S2: ["ENG1005"] }], {
    courseYear: "2027",
    courseCode: "E3001",
  })
  const out = validatePlan(
    state,
    new Map([
      ["ENG1005", unit("ENG1005", { year: "2026", fallbackFor: "2027" })],
    ]),
    new Map([["ENG1005", [offering("ENG1005", "S1")]]]),
    new Map()
  )
  const v = out.get(keyFor(0, 0, "ENG1005"))
  assert.ok(v)
  assert.equal(v.errors.length, 0)
  assert.equal(v.warnings[0]?.kind, "not_offered_in_period")
  assert.match(v.warnings[0].message, /2026 handbook/)
})

test("validatePlan: a mid-year start's Semester 1 checks the next year's offerings", () => {
  // Starts Semester 2, 2026, so the first study year's S1 is 2027.
  // FIT1061 runs in S1 in the 2027 handbook (S2 only in 2026).
  const state = planState([{ S2: [], S1: ["FIT1061"] }], {
    courseYear: "2026",
    startPeriod: "S2",
  })
  const ok = validatePlan(
    state,
    new Map([["FIT1061", unit("FIT1061", { year: "2027" })]]),
    new Map([["FIT1061", [offering("FIT1061", "S1")]]]),
    new Map()
  ).get(keyFor(0, 1, "FIT1061"))
  assert.ok(ok)
  assert.equal(ok.errors.length, 0)
  assert.equal(ok.warnings.length, 0)

  // Loaded from 2026 (no 2027 handbook yet): a forecast, so amber.
  const stale = validatePlan(
    state,
    new Map([["FIT1061", unit("FIT1061", { year: "2026" })]]),
    new Map([["FIT1061", [offering("FIT1061", "S2")]]]),
    new Map()
  ).get(keyFor(0, 1, "FIT1061"))
  assert.ok(stale)
  assert.equal(stale.errors.length, 0)
  assert.match(stale.warnings[0].message, /2027 offerings may differ/)
})

test("validatePlan: IBL onboarding in the same slot meets the placement's prerequisite", () => {
  // 2026: FIT3201 onboarding runs Term 1/3, FIT4042 placement Term 2/4,
  // so a student does both inside one semester, onboarding first.
  const term = (code: string, n: number) =>
    offering(code, "OTHER", { teachingPeriod: `Term ${n}` })
  const state = planState([{ S2: ["FIT3201", "FIT4042"] }])
  const out = validatePlan(
    state,
    unitMap(["FIT3201", "FIT4042"]),
    new Map([
      ["FIT3201", [term("FIT3201", 1), term("FIT3201", 3)]],
      ["FIT4042", [term("FIT4042", 2), term("FIT4042", 4)]],
    ]),
    new Map([["FIT4042", [prereqAny("FIT3201", "FIT3202")]]])
  )
  const v = out.get(keyFor(0, 0, "FIT4042"))
  assert.ok(v)
  assert.deepEqual(
    v.errors.map((e) => e.kind),
    []
  )
})

test("validatePlan: a semester unit in the same slot still isn't done before", () => {
  const state = planState([{ S2: ["FIT1008", "FIT4042"] }])
  const out = validatePlan(
    state,
    unitMap(["FIT1008", "FIT4042"]),
    new Map([
      ["FIT1008", [offering("FIT1008", "S2")]],
      ["FIT4042", [offering("FIT4042", "OTHER", { teachingPeriod: "Term 4" })]],
    ]),
    new Map([["FIT4042", [prereq("FIT1008")]]])
  )
  const v = out.get(keyFor(0, 0, "FIT4042"))
  assert.ok(v)
  assert.equal(v.errors[0]?.kind, "prereq_unmet")
})

const IT = buildTransitions([
  {
    name: "Faculty of IT",
    retrieved: "2026-10-30",
    units: [
      {
        code: "FIT2014",
        appliesTo: "BCS",
        advice: "Replace with FIT3235 from 2028",
        lastOffered: { year: 2027, period: "S2" },
        replacedBy: [["FIT3235"]],
      },
      {
        code: "FIT1008",
        advice: "Replace with FIT2115 (S1 and S2)",
        lastOffered: { year: 2026 },
        replacedBy: [["FIT2115"]],
      },
      {
        code: "FIT1058",
        advice: "Replace with MAT1830 (S1 and S2)",
        lastOffered: { year: 2026 },
        replacedBy: [["MAT1830"]],
      },
      { code: "FIT3235", firstOffered: { year: 2028 } },
      { code: "FIT3201", lastOffered: { year: 2028, period: "S1" } },
      {
        code: "FIT2119",
        firstOffered: { year: 2028 },
        periods: ["S1", "S2"],
      },
    ],
  },
])

test("offeringIssue: a unit is red after its final offering, with the faculty's advice", () => {
  // 2028 has no handbook, and 2027's still runs FIT2014 in S1.
  const res = offeringIssue({
    unit: unit("FIT2014", { year: "2027" }),
    offerings: [offering("FIT2014", "S1")],
    slotKind: "S1",
    slotYear: 2028,
    transitions: IT,
  })

  assert.equal(res?.severity, "error")
  assert.equal(res?.issue.kind, "no_longer_offered")
  assert.equal(res?.label, "Final offering Semester 2, 2027")
  assert.equal(
    res?.issue.message,
    "FIT2014's final offering is Semester 2, 2027. Faculty of IT advice (BCS): Replace with FIT3235 from 2028."
  )
})

test("offeringIssue: an Other slot in a unit's final year asks to check the dates", () => {
  // A term unit forecast from 2027 into 2028, its final year.
  const res = offeringIssue({
    unit: unit("FIT3201", { year: "2027" }),
    offerings: [offering("FIT3201", "OTHER")],
    slotKind: "OTHER",
    slotYear: 2028,
    transitions: IT,
  })

  assert.equal(res?.severity, "warning")
  assert.equal(res?.label, "Check the dates")
})

test("offeringIssue: the slot year's own handbook outranks a transition", () => {
  const res = offeringIssue({
    unit: unit("FIT2014", { year: "2028" }),
    offerings: [offering("FIT2014", "S1")],
    slotKind: "S1",
    slotYear: 2028,
    transitions: IT,
  })

  assert.equal(res, null)
})

test("offeringIssue: a new unit is red before it first runs and amber after", () => {
  const fit3235 = unit("FIT3235", { year: "2027", firstYear: "2027" })

  const before = offeringIssue({
    unit: fit3235,
    offerings: [],
    slotKind: "S1",
    slotYear: 2027,
    transitions: IT,
  })

  assert.equal(before?.severity, "error")
  assert.equal(before?.issue.kind, "not_yet_offered")
  assert.equal(
    before?.issue.message,
    "FIT3235 is a new unit and first runs in 2028."
  )

  const after = offeringIssue({
    unit: fit3235,
    offerings: [],
    slotKind: "S1",
    slotYear: 2028,
    transitions: IT,
  })

  assert.equal(after?.severity, "warning")
  assert.match(after?.issue.message ?? "", /teaching periods aren't published/)
})

test("offeringIssue: a new unit's stated periods stand in for offerings", () => {
  const args = {
    unit: unit("FIT2119", { year: "2027", firstYear: "2027" }),
    offerings: [],
    slotYear: 2028,
    transitions: IT,
  }

  assert.equal(offeringIssue({ ...args, slotKind: "S2" }), null)
  const winter = offeringIssue({ ...args, slotKind: "WINTER" })
  assert.equal(winter?.severity, "warning")
  assert.equal(
    winter?.issue.message,
    "FIT2119 runs in Semester 1 and Semester 2 from 2028, not Winter."
  )
})

test("offeringIssue: a new unit with no offerings is amber, an old one stays red", () => {
  const args = {
    offerings: [],
    slotKind: "S1" as const,
    slotYear: 2027,
    transitions: IT,
  }

  const fresh = offeringIssue({
    ...args,
    unit: unit("ABC1234", { year: "2027", firstYear: "2027" }),
  })

  assert.equal(fresh?.severity, "warning")
  assert.equal(fresh?.label, "No offerings published")

  const old = offeringIssue({
    ...args,
    unit: unit("ABC1234", { year: "2027", firstYear: "2020" }),
  })

  assert.equal(old?.severity, "error")
})

test("validatePlan: replaced units meet a new unit's prerequisites", () => {
  // FIT1058 and FIT1008 stand in for MAT1830 and FIT2115.
  const state = planState([
    { S1: ["FIT1058"], S2: ["FIT1008"] },
    { S1: [], S2: [] },
    { S1: ["FIT3235"], S2: [] },
  ])

  const out = validatePlan(
    state,
    new Map([
      ["FIT1058", unit("FIT1058")],
      ["FIT1008", unit("FIT1008")],
      ["FIT3235", unit("FIT3235", { year: "2027", firstYear: "2027" })],
    ]),
    offeringMap({ FIT1058: ["S1"], FIT1008: ["S2"] }),
    new Map([["FIT3235", [prereq("FIT2115", "MAT1830")]]]),
    IT
  )

  const v = out.get(keyFor(2, 0, "FIT3235"))
  assert.ok(v)
  assert.equal(v.errors.length, 0)
  assert.equal(v.warnings[0]?.kind, "not_offered_in_period")
})

test("validatePlan: a new unit missing from the handbook is a warning", () => {
  const state = planState([{ S1: [] }, { S1: [] }, { S1: ["FIT3235"] }])

  const v = validatePlan(state, new Map(), new Map(), new Map(), IT).get(
    keyFor(2, 0, "FIT3235")
  )

  assert.equal(v?.errors.length, 0)
  assert.equal(
    v?.warnings[0]?.message,
    "FIT3235 is a new unit from 2028 and isn't in the handbook yet."
  )
})

test("validatePlan: a retired unit missing from the handbook says so", () => {
  const state = planState([{ S1: [] }, { S1: ["FIT1008"] }])
  const out = validatePlan(state, new Map(), new Map(), new Map(), IT)
  const v = out.get(keyFor(1, 0, "FIT1008"))
  assert.equal(v?.errors[0]?.kind, "no_longer_offered")
  assert.equal(
    v?.errors[0]?.message,
    "FIT1008 is no longer offered from 2027. Faculty of IT advice: Replace with FIT2115 (S1 and S2)."
  )
})

function waiverCheck(
  years: Parameters<typeof planState>[0],
  requisites: [string, RequisiteBlock[]][],
  waivers: { unitCode: string; prerequisiteCode: string }[]
) {
  const codes = years.flatMap((y) => Object.values(y).flat()) as string[]

  const offerings = Object.fromEntries(
    codes.map((c) => [c, ["S1", "S2"] as const])
  )

  return validatePlan(
    planState(years, { waivers }),
    unitMap(codes),
    offeringMap(offerings),
    new Map(requisites),
    NO_TRANSITIONS
  )
}

const waive = (unitCode: string, prerequisiteCode: string) => ({
  unitCode,
  prerequisiteCode,
})

test("a waiver meets one code of an AND and leaves the rest required", () => {
  const out = waiverCheck(
    [{ S1: ["AAA3000"] }],
    [["AAA3000", [prereq("AAA2000", "AAA1000")]]],
    [waive("AAA3000", "AAA1000")]
  )

  const [issue] = out.get(keyFor(0, 0, "AAA3000"))!.errors

  assert.equal(issue?.kind, "prereq_unmet")
  assert.match(issue?.message ?? "", /need AAA2000 before AAA3000/)
  assert.deepEqual(issue?.relatedCodes, ["AAA2000"])
})

test("waiving one option meets an OR, and the unit relies on the waiver", () => {
  const out = waiverCheck(
    [{ S1: ["AAA3000"] }],
    [["AAA3000", [prereqAny("AAA1000", "AAA1001")]]],
    [waive("AAA3000", "AAA1001")]
  )

  const v = out.get(keyFor(0, 0, "AAA3000"))!

  assert.deepEqual(v.errors, [])
  assert.equal(v.reliesOnWaiver, true)
})

test("a waiver isn't relied on once an equivalent unit meets the rule", () => {
  const years = [{ S1: ["AAA1001"], S2: ["AAA3000"] }]

  const out = validatePlan(
    planState(years, { waivers: [waive("AAA3000", "AAA1000")] }),
    new Map([
      ["AAA1001", unit("AAA1001", { equivalents: ["AAA1000"] })],
      ["AAA3000", unit("AAA3000")],
    ]),
    offeringMap({ AAA1001: ["S1"], AAA3000: ["S2"] }),
    new Map([["AAA3000", [prereq("AAA1000")]]]),
    NO_TRANSITIONS
  )

  assert.equal(out.get(keyFor(0, 1, "AAA3000"))!.reliesOnWaiver, false)
})

test("one block can rely on a waiver while another stays unmet", () => {
  const out = waiverCheck(
    [{ S1: ["AAA3000"] }],
    [["AAA3000", [prereq("AAA1000"), prereq("AAA1001")]]],
    [waive("AAA3000", "AAA1000")]
  )

  const v = out.get(keyFor(0, 0, "AAA3000"))!

  assert.deepEqual(v.errors[0]?.relatedCodes, ["AAA1001"])
  assert.equal(v.reliesOnWaiver, true)
})

test("a waiver nothing needed isn't reported as relied on", () => {
  const out = waiverCheck(
    [{ S1: ["AAA1000"], S2: ["AAA3000"] }],
    [["AAA3000", [prereq("AAA1000")]]],
    [waive("AAA3000", "AAA1000")]
  )

  assert.equal(out.get(keyFor(0, 1, "AAA3000"))!.reliesOnWaiver, false)
})

test("a waiver applies only to the unit it names", () => {
  const out = waiverCheck(
    [{ S1: ["AAA3000", "AAA3001"] }],
    [
      ["AAA3000", [prereq("AAA1000")]],
      ["AAA3001", [prereq("AAA1000")]],
    ],
    [waive("AAA3000", "AAA1000")]
  )

  assert.deepEqual(out.get(keyFor(0, 0, "AAA3000"))!.errors, [])
  assert.equal(
    out.get(keyFor(0, 0, "AAA3001"))!.errors[0]?.kind,
    "prereq_unmet"
  )
})

test("a waived unit doesn't count as completed for later units", () => {
  const out = waiverCheck(
    [{ S1: ["AAA3000"], S2: ["AAA3001"] }],
    [
      ["AAA3000", [prereq("AAA1000")]],
      ["AAA3001", [prereq("AAA1000")]],
    ],
    [waive("AAA3000", "AAA1000")]
  )

  assert.equal(
    out.get(keyFor(0, 1, "AAA3001"))!.errors[0]?.kind,
    "prereq_unmet"
  )
})

test("a waiver doesn't meet a corequisite naming the same code", () => {
  const out = waiverCheck(
    [{ S1: ["AAA3000"] }],
    [["AAA3000", [prereq("AAA1000"), coreq("AAA1000")]]],
    [waive("AAA3000", "AAA1000")]
  )

  const { errors } = out.get(keyFor(0, 0, "AAA3000"))!

  assert.deepEqual(
    errors.map((e) => e.kind),
    ["coreq_unmet"]
  )
})

test("a waived code isn't taken, so it neither trips nor clears a prohibition", () => {
  const notPlanned = waiverCheck(
    [{ S1: ["AAA3000"] }],
    [["AAA3000", [prereq("AAA1000"), prohibition("AAA1000")]]],
    [waive("AAA3000", "AAA1000")]
  )

  assert.deepEqual(notPlanned.get(keyFor(0, 0, "AAA3000"))!.errors, [])

  const planned = waiverCheck(
    [{ S1: ["AAA1000"], S2: ["AAA3000"] }],
    [["AAA3000", [prohibition("AAA1000")]]],
    [waive("AAA3000", "AAA1000")]
  )

  assert.equal(
    planned.get(keyFor(0, 1, "AAA3000"))!.errors[0]?.kind,
    "prohibition_conflict"
  )
})

test("a waiver covers a retake of the unit in a later slot", () => {
  const out = waiverCheck(
    [{ S1: ["AAA3000"], S2: ["AAA3000"] }],
    [["AAA3000", [prereq("AAA1000")]]],
    [waive("AAA3000", "AAA1000")]
  )

  assert.deepEqual(out.get(keyFor(0, 0, "AAA3000"))!.errors, [])
  assert.deepEqual(out.get(keyFor(0, 1, "AAA3000"))!.errors, [])
})
