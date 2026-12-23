// The stages of CI's scene run (tools/shots.ts, #1234): which check belongs to which stage, in the order of a whole run. A run without a stage
// name runs every stage; with names it runs those only, so a workflow can divide the run into parts. Every check is in exactly one stage
// (test/shot-stages.test.ts), and no stage changes what a check measures or its limits. Pure: the checks themselves are handed in.

export const SHARED_GATES = ["sway", "decay", "cut", "sweep"] as const;
export type SharedGate = (typeof SHARED_GATES)[number];

export const STAGES = ["pictures", "flash", "steady", "frame-log", ...SHARED_GATES.map((g) => `shared-1-${g}` as const)] as const;
export type Stage = (typeof STAGES)[number];

/** The run's checks, each as the run calls it. */
export interface Checks {
  readonly trapSelfTest: () => Promise<unknown>;
  readonly screenshots: () => Promise<unknown>;
  readonly zoneShots: () => Promise<unknown>;
  readonly worstCase: () => Promise<unknown>;
  readonly pageStylesheet: () => Promise<unknown>;
  readonly joinQuality: () => Promise<unknown>;
  readonly lightMeasurement: () => Promise<unknown>;
  readonly beamFloor: () => Promise<unknown>;
  readonly flashGate: () => Promise<unknown>;
  readonly steadyLight: () => Promise<unknown>;
  readonly unmaskedText: () => Promise<unknown>;
  readonly reducedMotion: () => Promise<unknown>;
  readonly frameLog: (query: string, name: string) => Promise<unknown>;
  readonly shared: (gates: readonly SharedGate[]) => Promise<unknown>;
}

/** One thing the run does, under the progress watchdog by the name `what`. */
export interface Step { readonly what: string; readonly run: () => Promise<unknown> }

/** The stages the names choose, in the run's order; no name chooses all. An unknown or repeated name fails, so a part never runs less, or more, than it says. */
export function chosenStages(names: readonly string[]): Stage[] {
  const unknown = names.filter((n) => !(STAGES as readonly string[]).includes(n));
  if (unknown.length > 0) throw new Error(`unknown stage ${unknown.map((n) => `"${n}"`).join(", ")}; the stages are ${STAGES.join(", ")}`);
  if (new Set(names).size !== names.length) throw new Error(`a stage is named twice: ${names.join(", ")}`);
  return STAGES.filter((s) => names.length === 0 || names.includes(s));
}

/** The steps of the chosen stages. The shared-1 gates chosen are played by one step, so they are counted and written to artifacts/shared-one.json together. */
export function stepsOf(checks: Checks, names: readonly string[]): Step[] {
  const chosen = chosenStages(names);
  const all: readonly (Step & { readonly stage: Stage })[] = [
    { stage: "pictures", what: "the trap self-test", run: () => checks.trapSelfTest() },
    { stage: "pictures", what: "the scene screenshots", run: () => checks.screenshots() },
    { stage: "pictures", what: "the text shots (zoneShots)", run: () => checks.zoneShots() },
    { stage: "pictures", what: "the worst-case text shots", run: () => checks.worstCase() },
    { stage: "pictures", what: "the page stylesheet check", run: () => checks.pageStylesheet() }, // #823: the plain screen's stylesheet on the same page
    { stage: "pictures", what: "the join-quality check", run: () => checks.joinQuality() }, // #834: the room window's real mount hands each level the join steps to the renderer
    { stage: "pictures", what: "the light measurement", run: () => checks.lightMeasurement() },
    { stage: "pictures", what: "the beam floor check", run: () => checks.beamFloor() }, // S5b: the house look's beams keep their floor, and the check fails the look without it
    { stage: "flash", what: "the S6 flash gate", run: () => checks.flashGate() },
    { stage: "steady", what: "the steady-light check", run: () => checks.steadyLight() }, // --scene-steady-max: the haze and the wall, per region, with the motion phase held
    { stage: "frame-log", what: "the unmasked-text check", run: () => checks.unmaskedText() },
    { stage: "frame-log", what: "the reduced-motion shots", run: () => checks.reducedMotion() },
    { stage: "frame-log", what: "the frame log with the budget off", run: () => checks.frameLog("&budget=off", "frame-log-browser") }, // every run fits: the beams' speed through every burst the scheduler might skip
    { stage: "frame-log", what: "the frame log with the budget on", run: () => checks.frameLog("", "frame-log-browser-budget-on") }, // the product's own: the ramps and bursts the scheduler places
  ];
  const steps: Step[] = all.filter((s) => chosen.includes(s.stage)).map(({ what, run }) => ({ what, run }));
  const gates = SHARED_GATES.filter((g) => chosen.includes(`shared-1-${g}`));
  // Last, so that every other gate has run: the sway, the sweeps and a burst's decay count at most 1 in any second.
  if (gates.length > 0) steps.push({ what: "the shared-1 check", run: () => checks.shared(gates) });
  return steps;
}
