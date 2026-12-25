// A treadmill's and a foot pod's readings on the rider page against their spec (docs/design/running-class.md,
// "The readings"; ADR 0015 sections 3 to 5; issue #771), on the fake site and live process with the scripted
// browser sensor API (sensor-fake.ts) replaying the recorded notifications of web/fixtures/sensors/running.json
// and a paused clock. Every state at the four class sizes, the sheet in portrait. Each stage checks the state's
// words, and every shot also checks the rules: the page says nothing but `hello` to the live process, makes no
// request but its join, asks the browser only for the allowlisted services and characteristics, writes nothing
// to a sensor and stores no reading (rule 13: no running reading leaves the phone).
// Shots: screenshots/rider/running-<state>-<size>.png (SPEC_ONLY, SPEC_JOBS as in rider-shots.ts).
import { checkRiderShots } from "../lib/rider-shots.ts";
import { RUNNING_STATES } from "../lib/rider-running-states.ts";

checkRiderShots("a treadmill's and a foot pod's readings on the rider page against their spec", RUNNING_STATES);
