// What the presenter's sensor panel has to tell (docs/design/sensors.md, part 2). Pure, and apart from
// the other notices: a sensor module reaches no clock and no music link. Its state and its lines,
// never a reading.
import type { SensorsView } from "../sensors/view.ts";
import { notice } from "./board.ts";
import type { Notice } from "./board.ts";

export const sensorNotices = (v: SensorsView): Notice[] => [...notice("plate", v.failure), ...notice("note", v.state), ...notice("note", v.line)];
