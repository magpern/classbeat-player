// The rider's own sensors on the rider page against their spec (docs/design/sensors.md, S1 to S9;
// issue #663), on the fake site and live process with a scripted browser sensor API (sensor-fake.ts)
// and a paused clock: every state of the spec, the class states at the four sizes, the sheets in
// portrait. Each stage checks the state's words, and every shot also checks the rules: the page says
// nothing but `hello` to the live process, asks the browser only for the allowlisted services and
// characteristics (ADR 0012), writes nothing to a sensor and stores no reading.
// Shots: screenshots/rider/sensors-<state>-<size>.png (SPEC_ONLY, SPEC_JOBS as in rider-shots.ts).
import { checkRiderShots } from "../lib/rider-shots.ts";
import { SENSOR_STATES } from "../lib/rider-sensor-states.ts";

checkRiderShots("the rider's own sensors against their spec", SENSOR_STATES);
