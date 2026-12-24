// The handlebar companion page (docs/design/companion.md): the edge that joins the pure core to the
// browser. It reads the fragment boot.ts took, asks the site for a controller token, holds it in
// sessionStorage only (store.ts), opens the live WebSocket, and draws what the core says. A tick
// four times a second runs the countdown between state messages. Nothing here logs.
import { outcomeOf } from "./core/answer.ts";
import { answered, initialEntry, submit, typed } from "./core/entry.ts";
import type { Entry, Field, Way } from "./core/entry.ts";
import { NOT_LIVE_FOR_MS, press, startLive, step } from "./core/session.ts";
import type { Delta, Event, Live } from "./core/session.ts";
import { NOTHING_TOLD, tell } from "./core/spoken.ts";
import type { Screen, Told } from "./core/spoken.ts";
import type { Action } from "./core/state-check.ts";
import { liveView } from "./core/view.ts";
import type { LiveView } from "./core/view.ts";
import { idFromBytes } from "./core/wire.ts";
import { normaliseCode } from "./core/codes.ts";
import type { Fragment } from "./core/codes.ts";
import { say } from "../announce/region.ts";
import { signInAddressFor } from "../site/core/routes.ts";
import { onBroughtBack } from "../site/ui/brought-back.ts";
import { post, signedIn } from "./net.ts";
import { askingPage, connectingPage, droppedPage, endedPage, entryPage, lostPage, showLastSeen, showTrying } from "./render/pages.ts";
import { RunScreen } from "./render/run.ts";
import { fitKeys } from "./render/key-words.ts";
import { fitOnceFontsIn } from "./render/font-refit.ts";
import { fitAgainOnTextSize } from "../room/text-refit.ts";
import type { TextSizeRefit } from "../room/text-refit.ts";
import { LiveSocket } from "./socket.ts";
import { forgetToken, loadToken, saveToken } from "./store.ts";
import { ScreenWake } from "./wake.ts";

const TICK_MS = 250;
/** How long the page waits for the site's answer before it shows the form for someone signed out. */
const ASK_WAIT_MS = 3000;

const now = (): number => performance.now();
const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class CompanionApp {
  private entry: Entry;
  private live: Live | null = null;
  private socket: LiveSocket | null = null;
  private run: RunScreen | null = null;
  private lastHeard = 0;
  /** What is on screen, so a page is built again only when it changes. */
  private shown = "";
  private page: HTMLElement | null = null;
  /** Fits the keys of a page without the class again when the text size changes. */
  private textSize: TextSizeRefit | null = null;
  /** Until then, an entry page that does not know who is signed in waits instead of showing a form. */
  private askUntil = 0;
  /** How often the site has been asked: only the latest answer counts. */
  private asks = 0;
  /** Something was typed in the form since the site was asked. */
  private typedIn = false;
  /** What a screen reader has been told (core/spoken.ts). */
  private told: Told = NOTHING_TOLD;
  private readonly spoken: HTMLElement;
  private readonly host: HTMLElement;
  private readonly wake: ScreenWake;

  constructor(host: HTMLElement, fragment: Fragment) {
    this.host = host;
    // In the document from the start (index.html); the pages are put before it.
    this.spoken = host.querySelector<HTMLElement>("#spoken")!;
    this.wake = new ScreenWake(() => this.draw());
    this.entry = initialEntry(fragment.join);
    setInterval(() => this.tick(), TICK_MS);
    addEventListener("resize", () => (this.run ? this.run.fit() : this.fitPage()));
    onBroughtBack(
      () => this.broughtBack(),
      () => this.left(),
    );
    const token = loadToken();
    if (token && !fragment.join) {
      this.connect(token);
      this.draw();
      return;
    }
    void this.ask();
    if (fragment.join && fragment.control) {
      // The presenter window's QR code: class code and control code, sent at once.
      this.entry = { ...this.entry, controlCode: fragment.control };
      void this.send("code");
    }
  }

  /** The page is left: only the class code is kept. The connection ends, and what a screen reader was told, or was still to be told, goes. */
  private left(): void {
    this.socket?.stop();
    this.socket = null;
    this.live = null;
    this.entry = initialEntry(this.entry.classCode || null);
    this.told = NOTHING_TOLD;
    say(this.spoken, "");
  }

  /** The browser brought the page back: the site is asked again, with the token if there is one. */
  private broughtBack(): void {
    this.shown = "";
    const token = loadToken();
    if (token) {
      this.connect(token);
      this.draw();
    } else {
      this.wake.want(false);
      void this.ask();
    }
  }

  /**
   * Asks the site whether this browser is signed in; the answer picks the entry page's form. Every
   * way to that page asks here, and until the answer, or for 3 s, it shows no form. An answer that
   * comes later leaves a form alone that someone is using.
   */
  private async ask(): Promise<void> {
    const asked = (this.asks += 1);
    this.entry = { ...this.entry, signedIn: null };
    this.askUntil = now() + ASK_WAIT_MS;
    this.typedIn = false;
    this.draw();
    const yes = await signedIn();
    if (asked !== this.asks) return;
    this.askUntil = 0;
    if (this.shown.startsWith('["entry"') && (this.typedIn || this.page?.contains(document.activeElement))) return;
    this.entry = { ...this.entry, signedIn: yes };
    this.draw();
  }

  private async send(way: Way): Promise<void> {
    const r = submit(this.entry, way);
    this.entry = r.entry;
    if ("signIn" in r) {
      // The site's sign-in page, asked to come back here with the class code (never the control
      // code): the entry is in the fragment, so it goes to no server (issue #263).
      location.assign(signInAddressFor("control", normaliseCode(this.entry.classCode)));
      return;
    }
    this.draw();
    if (!("send" in r)) return;
    const outcome = outcomeOf(await post(r.send));
    const a = answered(this.entry, way, outcome);
    this.entry = a.entry;
    if (a.token) {
      saveToken(a.token);
      this.entry = { ...this.entry, controlCode: "" };
      this.connect(a.token);
    }
    this.draw();
  }

  private connect(token: string): void {
    this.socket?.stop();
    this.live = startLive();
    this.lastHeard = now();
    const socket = new LiveSocket(token, (e) => this.onEvent(socket, e), now);
    this.socket = socket;
    socket.start();
    this.wake.want(true);
  }

  private onEvent(socket: LiveSocket, e: Event): void {
    if (socket !== this.socket || !this.live) return;
    if (e.type === "message" || e.type === "opened") this.lastHeard = e.at;
    this.live = step(this.live, e);
    if (this.live.gone) this.leave(false);
    this.draw();
  }

  /** The socket is done with: closed by the page, or the session dropped or ended this phone. */
  private leave(clear: boolean): void {
    this.socket?.stop();
    this.socket = null;
    forgetToken();
    this.wake.want(false);
    if (clear) this.live = null;
  }

  private tick(): void {
    // Without a session only what a screen reader was told can change: it is emptied in time.
    if (!this.live || this.live.gone) return this.draw();
    const at = now();
    this.live = step(this.live, { type: "tick", at });
    // Connected, the computer in, and nothing heard for 10 s: the connection has gone quiet.
    if (this.live.conn === "open" && this.live.hostIn && at - this.lastHeard > NOT_LIVE_FOR_MS) {
      this.lastHeard = at;
      this.socket?.restart();
    }
    this.draw();
  }

  private onPress(action: Action, deltaMs?: Delta): void {
    if (!this.live || !this.socket) return;
    const id = idFromBytes(crypto.getRandomValues(new Uint8Array(16)));
    const r = press(this.live, action, id, now(), deltaMs);
    if (!r || !this.socket.send(r.command)) return;
    this.live = r.live;
    this.draw();
  }

  private retry(): void {
    this.socket?.retryNow();
    this.draw();
  }

  /** "Cancel" and "Get control again": back to the entry page with the class code kept. */
  private backToEntry(): void {
    this.leave(true);
    this.entry = initialEntry(this.entry.classCode || null);
    void this.ask();
  }

  private onTyped(field: Field, text: string): void {
    this.typedIn = true;
    const before = this.entry.error;
    this.entry = typed(this.entry, field, text);
    if (before !== this.entry.error) this.draw();
  }

  private mount(key: string, build: () => HTMLElement): void {
    if (key === this.shown) return;
    const focused = document.activeElement instanceof HTMLInputElement ? document.activeElement.id : "";
    this.shown = key;
    this.run?.release();
    this.run = null;
    this.textSize?.release();
    this.textSize = null;
    const next = build();
    if (this.page) this.page.replaceWith(next);
    else this.host.prepend(next);
    this.page = next;
    // The class view fits itself (render/run.ts).
    if (key !== "run") {
      this.textSize = fitAgainOnTextSize(next, () => this.fitPage());
      this.fitPage();
    }
    const again = focused ? document.getElementById(focused) : null;
    if (again instanceof HTMLInputElement) {
      again.focus();
      again.setSelectionRange(again.value.length, again.value.length);
    }
  }

  private fitPage(): void {
    if (!this.page) return;
    this.textSize?.fitted();
    fitKeys(this.page);
    const page = this.page;
    fitOnceFontsIn(() => this.page === page && !this.run && this.fitPage());
  }

  private draw(): void {
    const t = tell(this.told, this.paint());
    this.told = t.told;
    if (t.words !== null) say(this.spoken, t.words);
  }

  /** Puts the page for the moment on screen, and says which it was. */
  private paint(): Screen {
    const live = this.live;
    if (!live) {
      const e = this.entry;
      if (e.signedIn === null && now() < this.askUntil) {
        this.mount("asking", askingPage);
        // What is not on the screen yet is not said: a code's failure waits for its form.
        return { page: "entry", error: null, full: false, asking: e.busy !== null || e.full, at: now() };
      }
      const key = JSON.stringify(["entry", e.signedIn, e.busy, e.error, e.full, e.byCode, this.wake.works]);
      this.mount(key, () => entryPage(e, this.wake.works, { typed: (f, t) => this.onTyped(f, t), submit: (w) => void this.send(w) }));
      return { page: "entry", error: e.error, full: e.full, asking: e.busy !== null, at: now() };
    }
    const at = now();
    const view = liveView(live, at);
    this.paintLive(view);
    return { page: "live", live, view, at };
  }

  private paintLive(v: LiveView): void {
    switch (v.kind) {
      case "connecting":
        return this.mount("connecting", () => connectingPage(() => this.backToEntry()));
      case "dropped":
        return this.mount("dropped", () => droppedPage(() => this.backToEntry()));
      case "ended":
        return this.mount("ended", () => endedPage(() => this.backToEntry()));
      case "lost":
        this.mount(JSON.stringify({ ...v, lastSeen: "" }), () => lostPage(v, () => this.retry()));
        showTrying(this.host, this.socket?.trying() ?? false);
        return showLastSeen(this.host, v.lastSeen);
      case "run":
        if (!this.run || this.shown !== "run") {
          const screen = new RunScreen({ press: (a, d) => this.onPress(a, d), now, reducedMotion });
          this.mount("run", () => screen.root);
          this.run = screen;
        }
        this.run.update(v);
    }
  }
}
