// Rider mode's page (docs/design/app-rider-join.md, issue #633): the edge that joins flow.ts to the
// DOM and to native code. The page sends native code the class code and the nickname, and nothing
// else; native code holds the rider token, opens the live link and passes on only messages meant
// for a rider (RiderSession.kt). The rider's FTP and maximum heart rate stay in this page's memory,
// and in storage only while "Remember on this phone" is on (numbers.ts). Every ending deletes them
// and opens step 1 with nothing of this rider. After a leave nothing is left that tries or waits,
// and an answer from before it changes nothing. Nothing here logs.
import { ScreenWake } from "../../../../web/src/companion/wake.ts";
import type { FieldName } from "../../../../web/src/rider/core/join.ts";
import { liveView } from "../../../../web/src/rider/core/view.ts";
import type { RunView } from "../../../../web/src/rider/core/view.ts";
import { numbersSheet } from "../../../../web/src/rider/render/form.ts";
import type { FormHandlers } from "../../../../web/src/rider/render/form.ts";
import { waitingPage } from "../../../../web/src/rider/render/pages.ts";
import { RiderRun } from "../../../../web/src/rider/render/run.ts";
import { SensorPanel } from "../../../../web/src/rider/sensor-panel.ts";
import type { SensorSource } from "../../../../web/src/sensors/source.ts";
import type { RiderModePlugin } from "../modes/bridge.ts";
import { Announcer } from "./announcer.ts";
import { endIfOver } from "./ending.ts";
import { ENDING_WORDS, askLeave, backToCode, complete, continueCode, ended, joinAnswered, joinPressed, keepRiding, livePlate, onEvent, retry, start } from "./flow.ts";
import type { Flow } from "./flow.ts";
import { LeaveGuard } from "./leave-guard.ts";
import { NativeLink, pageClock } from "./link.ts";
import { parseJoinReply } from "./native.ts";
import type { NativeEvent } from "./native.ts";
import { donePressed, forgotten, rememberPressed, typedInto } from "./numbers-form.ts";
import { Numbers } from "./numbers.ts";
import { NO_SENSORS, codePage, detailsPage, formKey, leavePage, notice, refusedWithTag } from "./pages.ts";
import { HEADING, Stage, byAction } from "./stage.ts";
import { ModeStrip } from "./strip.ts";

const TICK_MS = 250;
const now = (): number => performance.now();

export class RiderModeApp {
  private flow: Flow;
  private link: NativeLink | null = null;
  /** My numbers is open; it stays so behind "Leave the class?" when it asked it. */
  private sheet = false;
  private run: RiderRun | null = null;
  private runDone = false;
  /** Counts the joins and the leaves: an answer to a join from before the last one changes nothing. */
  private attempt = 0;
  private readonly spoken: Announcer;
  private readonly stage: Stage;
  private readonly guard: LeaveGuard;
  private readonly strip: ModeStrip;
  private readonly native: RiderModePlugin;
  private readonly numbers = new Numbers(() => localStorage);
  private readonly wake: ScreenWake;
  private readonly handlers: FormHandlers;
  private readonly sensors: SensorPanel;

  /** `source`: the rider's own sensors, from the entry point (rider.ts passes the unavailable one). */
  constructor(native: RiderModePlugin, host: HTMLElement, source: SensorSource) {
    this.native = native;
    this.stage = new Stage(host, () => this.draw());
    this.spoken = new Announcer(host.querySelector<HTMLElement>("#spoken")!);
    this.guard = new LeaveGuard(host, now);
    this.wake = new ScreenWake(() => this.draw());
    this.sensors = new SensorPanel(source, () => this.draw(), NO_SENSORS);
    const storage = this.numbers.works();
    this.flow = start(storage, storage ? this.numbers.load() : null);
    this.handlers = {
      typed: (f, t) => this.onTyped(f, t),
      join: () => void this.join(),
      remember: () => this.toggleRemember(),
      forget: () => this.forget(),
      done: () => this.done(),
      leave: () => this.leavePressed(),
      quiet: true, // the one live region says the plates and the errors
    };
    this.strip = new ModeStrip(native, () => this.draw());
    setInterval(() => this.tick(), TICK_MS);
    this.draw();
  }

  private set(f: Flow): void {
    const was = this.flow;
    this.flow = f;
    if (endIfOver(was, f, this.numbers)) this.over();
    this.draw();
  }

  /** The class is over for this page (any ending): no link, no wake lock (ending.ts deleted the numbers). */
  private over(): void {
    this.link?.stop();
    this.link = null;
    this.wake.want(false);
    this.sheet = false;
    this.sensors.stop();
  }

  private onTyped(field: FieldName, text: string): void {
    const before = JSON.stringify(this.flow.form.errors);
    this.flow = typedInto(this.flow, field, text, this.sheet);
    if (before !== JSON.stringify(this.flow.form.errors)) this.draw();
  }

  /** Join or Done: what "Remember on this phone" asks for (numbers.ts). */
  private kept(f: Flow): Flow {
    return { ...f, form: { ...f.form, remembered: this.numbers.keep(f.form, f.mine) } };
  }

  private async join(): Promise<void> {
    this.spoken.pressed();
    const r = joinPressed(this.flow);
    this.flow = r.flow;
    if (!r.send) return this.drawErrors();
    this.flow = this.kept(this.flow);
    this.draw();
    const attempt = ++this.attempt;
    const raw = await this.native.join({ session: r.send.session, nickname: r.send.nickname }).catch(() => null);
    if (attempt !== this.attempt) return;
    this.set(joinAnswered(this.flow, parseJoinReply(raw), now()));
    if (this.flow.live && !this.link) this.connect();
  }

  private connect(): void {
    const link = new NativeLink(this.native, (e) => this.onEvent(link, e), pageClock);
    this.link = link;
    link.start();
    this.wake.want(true);
  }

  private onEvent(link: NativeLink, e: NativeEvent): void {
    if (link !== this.link) return;
    if (e.kind === "back" && this.flow.screen === "live" && (this.sheet || this.sensors.close())) {
      this.sheet = false;
      return this.draw();
    }
    this.set(onEvent(this.flow, e, now()));
  }

  /** A press of the page's "Leave": in My numbers, while the class goes on, it asks first. */
  private leavePressed(): void {
    if (this.sheet && !complete(this.flow)) return this.set(askLeave(this.flow));
    this.leave();
  }

  /** The rider leaves, at once: native code closes the link and drops what it holds; the page opens step 1. */
  private leave(): void {
    this.attempt++;
    this.native.leave().catch(() => undefined);
    this.set(ended(this.flow, "left"));
  }

  private toggleRemember(): void {
    this.flow = rememberPressed(this.flow);
    this.draw();
  }

  /** Forget: both values leave storage too. The key that was pressed is gone, so the heading has the focus. */
  private forget(): void {
    this.numbers.forget();
    this.flow = forgotten(this.flow);
    this.draw();
    this.stage.focus(HEADING);
  }

  private done(): void {
    this.spoken.pressed();
    const { flow, ok } = donePressed(this.flow);
    this.flow = ok ? this.kept(flow) : flow;
    if (!ok) return this.drawErrors();
    this.sheet = false;
    this.draw();
  }

  private tick(): void {
    if (this.flow.screen === "live") this.draw(); // else the page is still, but words may wait
    else this.tell();
  }

  private tell(): void {
    this.spoken.look({ flow: this.flow, at: now(), sheet: this.sheet, strip: this.strip.words, sensors: this.sensors.heard() });
  }

  private drawErrors(): void {
    this.draw();
    this.stage.focusError();
  }

  private codeStep(): void {
    const f = this.flow;
    const words = f.ending ? ENDING_WORDS[f.ending] : null;
    const next = (): void => {
      this.spoken.pressed();
      this.set(continueCode(this.flow));
      this.stage.focusError();
    };
    const build = (): HTMLElement => {
      const plates = [...this.strip.plates(), ...(words ? [notice(...words)] : [])];
      return codePage(f.form, { typed: (t) => this.onTyped("code", t), continue: next }, plates, this.strip.nav());
    };
    this.stage.show("code", JSON.stringify([f.form.errors, f.ending, this.strip.key]), "#rider-code", build);
  }

  private draw(): void {
    const f = this.flow;
    const form = f.form;
    const plate = livePlate(f, now());
    // Which "Leave" on the page leaves at once, if one does (leave-guard.ts).
    let atOnce: string | null = null;
    switch (f.screen) {
      case "code":
        this.codeStep();
        break;
      case "details":
        if (form.busy) atOnce = this.joining(null);
        else this.stage.show("details", formKey(this.flow.form), "#rider-nickname", () => detailsPage(form, this.handlers, () => this.set(backToCode(this.flow))));
        break;
      case "not_joined":
      case "no_connection": {
        const kind = f.screen;
        this.stage.show(kind, "", HEADING, () => refusedWithTag(kind, form.code, () => this.set(retry(this.flow))));
        break;
      }
      case "leave":
        atOnce = "question";
        this.stage.show("leave", "", byAction("keep_riding"), () => leavePage(() => this.leave(), () => this.set(keepRiding(this.flow))));
        break;
      case "live":
        atOnce = this.drawLive(plate);
    }
    this.guard.shows(atOnce);
    this.tell();
  }

  /** Joining is one page, before and after the join is answered. */
  private joining(plate: string | null): string {
    const busy = { ...this.flow.form, busy: true };
    const build = (): HTMLElement => detailsPage(busy, this.handlers, () => undefined, plate);
    this.stage.show("joining", JSON.stringify([formKey(this.flow.form), plate]), HEADING, build);
    return "joining";
  }

  /** The class, or the page that stands in for it. Answers which "Leave" on it leaves at once, if one does. */
  private drawLive(plate: string | null): string | null {
    const f = this.flow;
    if (!f.live) return null;
    const v = liveView(f.live, now(), f.nickname, f.mine);
    switch (v.kind) {
      case "joining":
        return this.joining(plate);
      case "waiting": {
        const { works } = this.wake;
        this.stage.show("waiting", JSON.stringify([v, works]), HEADING, () => waitingPage(v.who, v.down, works, () => this.leavePressed(), true));
        return "waiting";
      }
      case "removed":
      case "ended":
      case "lapsed":
        // flow.ts has already opened step 1 for these; nothing of the class stays on screen.
        return null;
      case "run":
        return this.drawRun(v);
    }
  }

  private drawRun(v: RunView): string | null {
    const from = this.stage.page;
    if (v.done) this.sensors.stop();
    const s = this.sensors.sheet();
    if (s) {
      // One page while it is open: a device that changes is changed in place (patch.ts).
      this.stage.show("sensors", s.key, HEADING, s.build);
      return null;
    }
    if (this.sheet) {
      // From the question, "Keep riding" goes back to the key that asked it.
      this.stage.show("sheet", formKey(this.flow.form), from === "leave" ? byAction("leave") : HEADING, () => numbersSheet(this.flow.form, this.handlers));
      return v.done ? "sheet" : null;
    }
    const completes = v.done && !this.runDone;
    this.runDone = v.done;
    if (!this.run || from !== "run") {
      const run = new RiderRun(() => this.openSheet(), () => this.sensors.press(), () => this.leavePressed(), true);
      const { root, release } = run;
      this.stage.view("run", root, release);
      this.run = run;
      // On the page first: the view measures itself as it is drawn.
      run.update(v, this.wake.works, this.sensors.view(v.effort));
      // The view itself has the focus, as it has no heading but "Class complete".
      this.stage.focus(from === "sheet" || from === "leave" ? `${byAction("my_numbers")}, ${HEADING}` : HEADING);
    } else {
      const { run } = this;
      this.stage.keepFocus(() => run.update(v, this.wake.works, this.sensors.view(v.effort)));
      if (completes) this.stage.focus(HEADING);
    }
    return v.done ? "complete" : null;
  }

  private openSheet(): void {
    this.sheet = true;
    this.draw();
  }
}
