// The minimal presenter: the class's intervals and the clock state, unstyled (the real screens
// wait for the design spec). Text only through textContent; nothing from a file becomes markup.
import { classNotices } from "../core/announce/presenter-notices.ts";
import { describeReason } from "../core/link/macos-reason.ts";
import { clockText, targetText, zoneText } from "../core/format.ts";
import type { PairingView } from "../core/pairing/view.ts";
import type { Snapshot } from "../core/snapshot.ts";
import { statusText } from "../core/status-text.ts";
import { pageAnnouncer } from "./announcer.ts";
import { mountLive } from "./live-panel.ts";
import type { LiveApi } from "./live-panel.ts";
import { mountMusicNotice } from "./music-notice.ts";
import { mountPairing } from "./pairing-panel.ts";
import { mountRiders } from "./riders-panel.ts";
import { mountSensors } from "./sensors-panel.ts";
import { planInputOf } from "../core/sensors/plan-input.ts";
import { UNAVAILABLE_SOURCE } from "../core/sensors/unavailable-source.ts";
import type { RidersApi } from "./riders-panel.ts";

interface PlayerApi extends LiveApi, RidersApi {
  getState(): Promise<Snapshot | null>;
  command(cmd: unknown): Promise<Snapshot | null>;
  openDropped(name: string, text: string): Promise<Snapshot | null>;
  onUpdate(cb: (s: Snapshot) => void): void;
  startPairing(): Promise<PairingView | null>;
  pairingState(): Promise<PairingView | null>;
  unpair(): Promise<PairingView | null>;
}

const api = (window as unknown as { player: PlayerApi }).player;
const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};
const setText = (id: string, text: string): void => {
  $(id).textContent = text;
};

// The music files lines of a local class on the manual clock (renderer/music-notice.ts).
const renderMusic = mountMusicNotice();

// The sensor panel reads a source and never the shell: the shipped source is the unavailable stand-in.
const sensors = mountSensors(UNAVAILABLE_SOURCE);

let shownLoad = -1;
const heard = pageAnnouncer();
// An <output> is a live region of its own unless its role is taken away: only #spoken is one.
for (const o of document.querySelectorAll("output")) o.setAttribute("role", "none");

function renderIntervals(s: Snapshot): void {
  const body = $("intervals");
  if (s.loadId !== shownLoad) {
    shownLoad = s.loadId;
    body.replaceChildren();
    for (const [i, iv] of (s.doc?.intervals ?? []).entries()) {
      const row = document.createElement("tr");
      const cells = ["", String(i + 1), clockText(iv.start_ms), clockText(iv.length_ms), zoneText(iv.zone, s.doc?.zone_scale ?? []), targetText(iv), iv.cue];
      for (const text of cells) {
        const td = document.createElement("td");
        td.textContent = text;
        row.append(td);
      }
      body.append(row);
    }
  }
  const current = s.view?.intervalIndex ?? -1;
  [...body.children].forEach((row, i) => {
    const mark = i === current ? "now" : "";
    if (row.firstElementChild && row.firstElementChild.textContent !== mark) row.firstElementChild.textContent = mark;
    if (i === current) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
  });
}

let shownCandidates = "";

// The music link: its state, the announcement with its undo, and the pick between repeated songs.
function renderLink(s: Snapshot): void {
  const k = s.link;
  const hide = (id: string, hidden: boolean): void => {
    $(id).hidden = hidden;
  };
  hide("link", k === null);
  if (!k) return;
  setText("link-state", k.state);
  hide("link-unavailable", !k.unavailable);
  hide("link-reason", k.noReading === null);
  setText("link-reason", k.noReading === null ? "" : describeReason(k.noReading));
  hide("link-guess", !k.guessing);
  hide("link-hold", !k.held);
  hide("link-announcement", k.announcement === null);
  setText("link-announcement", k.announcement ?? "");
  hide("link-playlist", !k.playlistNotLoaded);
  // The notice takes the link state's place (presenter.md); it shows only while following in a quiet state,
  // so the unavailable and no-reading reasons of the manual clock never share the line with it.
  const stateLine = $("link-state").parentElement;
  if (stateLine) stateLine.hidden = k.playlistNotLoaded;
  hide("undo", !k.canUndo);
  hide("follow", k.mode === "following" || !k.available);
  hide("manual", k.mode === "manual" || !k.available);
  hide("crossfade-measured", k.measuredCrossfadeMs === null);
  setText("crossfade-measured-value", k.measuredCrossfadeMs === null ? "" : `${Math.round(k.measuredCrossfadeMs / 100) / 10} s`);
  hide("crossfade-differs", !k.crossfadeDiffers);
  hide("link-pick", k.candidates.length === 0);
  const key = k.candidates.join(",");
  if (key !== shownCandidates) {
    shownCandidates = key;
    $("link-pick-buttons").replaceChildren(
      ...k.candidates.map((songIndex) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = `Song ${songIndex + 1}`;
        b.addEventListener("click", () => void api.command({ type: "pick", songIndex }).then(render));
        return b;
      }),
    );
  }
  // Rules 6 and 7: while holding, the countdown is the time until the next song is expected.
  if (k.holdRemainingMs !== null) setText("interval-left", clockText(k.holdRemainingMs));
  if (k.mode === "following") setText("class-left", clockText(k.classRemainingMs));
}

function render(s: Snapshot | null): void {
  if (!s) return;
  sensors.setPlan(planInputOf(s));
  sensors.classOver(s.view?.status === "ended");
  setText("title", s.doc ? s.doc.class.title : "No class open");
  const err = $("error");
  err.hidden = s.error === null;
  err.textContent = s.error?.message ?? "";
  const details = $("error-details");
  details.hidden = !s.error || s.error.details.length === 0;
  details.replaceChildren(
    ...(s.error?.details ?? []).map((d) => {
      const li = document.createElement("li");
      li.textContent = d;
      return li;
    }),
  );
  $("clock").hidden = s.view === null;
  if (s.view) {
    const v = s.view;
    setText("status", statusText(v, s.link));
    setText("class-time", clockText(v.classMs));
    setText("class-length", clockText(v.lengthMs));
    setText("class-left", clockText(v.classRemainingMs));
    setText("interval-number", String(v.intervalIndex + 1));
    setText("interval-left", clockText(v.intervalRemainingMs));
    setText("crossfade", `${v.plannedCrossfadeMs / 1000} s`);
  }
  setText("previous", s.controls?.previous ?? "Previous interval");
  setText("next", s.controls?.next ?? "Next interval");
  renderIntervals(s);
  renderLink(s);
  // The plate's words are told only while it shows: a closed one does not come back.
  heard.drawn("class", classNotices(s, renderMusic(s)));
}

const buttons: Record<string, unknown> = {
  start: { type: "start" },
  pause: { type: "pause" },
  resume: { type: "resume" },
  previous: { type: "previous" },
  next: { type: "next" },
  back5: { type: "jump", deltaMs: -5000 },
  forward5: { type: "jump", deltaMs: 5000 },
  undo: { type: "undo" },
  follow: { type: "follow" },
  manual: { type: "manual" },
};
for (const [id, cmd] of Object.entries(buttons)) {
  $(id).addEventListener("click", () => void api.command(cmd).then(render));
}

// Drag and drop: the dropped file's text goes to the shell, never its path. The page never
// navigates to a dropped file (the shell refuses navigation as well).
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  void file.text().then((text) => api.openDropped(file.name, text)).then(render);
});

api.onUpdate(render);
mountPairing(api);
mountLive(api);
mountRiders(api);
void api.getState().then(render);
