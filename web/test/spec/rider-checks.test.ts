// The rider page's measurable checks (docs/design/rider.md, R1 to R12) on the real page, on the fake
// site and live process with recorded `rider_state` messages and a paused clock: every state of the
// spec and the worst cases, the class and ending states at the four sizes, the forms in portrait.
// Each stage also checks the state's words. The stages are in ../lib/rider-stages.ts, the shots and
// their checks in ../lib/rider-shots.ts (SPEC_ONLY, SPEC_JOBS).
import { checkRiderShots } from "../lib/rider-shots.ts";
import { RIDER_STATES } from "../lib/rider-states.ts";

checkRiderShots("the rider page against its spec", RIDER_STATES);
