export type Group = "hint" | "detail" | "more" | "gauge" | "label" | "rest" | "effort" | "key" | "page";
export interface LargeText {
  /** The words and which of the texts with the same words it is, in the order of the page. */
  readonly key: string;
  readonly group: Group;
  /** The column it stands in: sideways the effort has one of its own. */
  readonly side: "effort" | "rest";
  /** The font size in CSS px. */
  readonly size: number;
  readonly shown: boolean;
  /** How many of its characters can be seen. */
  readonly seen: number;
  /** A label or a unit of the effort: they have one step. */
  readonly word: boolean;
  /** One step larger it is too wide for its room by itself: held for its width, not for the height. */
  readonly full: boolean;
}
export interface LargeMeasure {
  readonly texts: readonly LargeText[];
  /** The width of each gauge, but for a lost measure's with a plate; 0: left out. */
  readonly gauges: readonly number[];
  /** The box of each key, by its action's place in the row. */
  readonly keys: readonly (readonly [number, number, number, number])[];
  /** The width of the square or dot before each text that has one, by the text's words. */
  readonly marks: readonly (readonly [string, number])[];
  /** How far the countdown's digits are below the white plate over them; null: no such plate. */
  readonly air: number | null;
  readonly problems: readonly string[];
  /** What was held or left out although there is room for it. */
  readonly room: readonly string[];
}
export default function riderLarge(arg: { scale: number; steps: readonly number[]; page: boolean; was: LargeMeasure | null }): LargeMeasure;
