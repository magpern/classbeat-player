// The shapes of the host's live session (session-model.ts): its phases, the model, the events it
// takes and the effects it asks for. Pure: types and the state at each start of the app.
import type { CancelCode } from "../../../../../schema/generated/ts/live-cancel-code.d.ts";
import type { CodeCancelled } from "../../../../../schema/generated/ts/live-code-cancelled.d.ts";
import type { Drop } from "../../../../../schema/generated/ts/live-drop.d.ts";
import type { DropRider } from "../../../../../schema/generated/ts/live-drop-rider.d.ts";
import type { Lock } from "../../../../../schema/generated/ts/live-lock.d.ts";
import type { MakeCode } from "../../../../../schema/generated/ts/live-make-code.d.ts";
import type { NewJoinCode } from "../../../../../schema/generated/ts/live-new-join-code.d.ts";
import type { CompanionAction } from "./actions.ts";
import type { HostInbound, Slot, StartAnswer, StartRefusal, StartedSession } from "./host-wire.ts";
import { NO_DROPS } from "./drop-policy.ts";
import type { Drops } from "./drop-policy.ts";
import type { HeldOver } from "./held-over.ts";
import { NO_RIDERS } from "./riders-model.ts";
import type { Riders } from "./riders-model.ts";
import type { StartFacts } from "./start-policy.ts";

/** What the host sends the server of its own accord (the session's operations). */
export type HostOperation = MakeCode | Drop | DropRider | Lock | NewJoinCode | CancelCode;

export type Phase = "idle" | "starting" | "connecting" | "live" | "reconnecting" | "ended" | "refused";
export type Refusal = StartRefusal | "not_paired" | "no_class";
/** Why a session ended, as the presenter tells it. */
export type EndReason = "host_ended" | "revoked" | "expired" | "lost" | "gone" | "replaced" | "class_changed";
/** A phone's place: never held, held and connected, or held by a phone that is away. */
export type Place = "none" | "connected" | "away";

export interface Applied {
  readonly slot: Slot;
  readonly action: CompanionAction;
  readonly deltaMs: number | null;
  readonly until: number;
}

export interface LiveModel {
  readonly phase: Phase;
  readonly refusal: Refusal | null;
  readonly ended: EndReason | null;
  readonly session: StartedSession | null;
  /** The class run's random id, sent in every state message. */
  readonly run: string | null;
  /** The start request waited for, 0 when there is none; answers of older ones are not taken. */
  readonly request: number;
  readonly requests: number;
  /** The current connection's number, 0 when there is none; events of older ones are ignored. */
  readonly socket: number;
  readonly sockets: number;
  readonly attempt: number;
  readonly lostAt: number | null;
  readonly places: readonly [Place, Place];
  readonly code: { readonly code: string; readonly expiresAt: number } | null;
  readonly codeNote: Exclude<CodeCancelled["reason"], "replaced"> | null;
  /** A control code stopped being shown while the host was away: `cancel_code` goes first after the next `welcome` (code-cancel.ts). */
  readonly cancelPending: boolean;
  /** Each place's drop waiting for the server's answer, or to go again after the next `welcome` (drop-policy.ts). */
  readonly drops: Drops;
  readonly line: Applied | null;
  /** The riders in (riders-model.ts): memory only, gone with the session. */
  readonly riders: Riders;
}

export type Credential = "ok" | "none" | "expired";

export type LiveEvent =
  | { readonly type: "start"; readonly run: string; readonly facts: StartFacts }
  | { readonly type: "answer"; readonly request: number; readonly answer: StartAnswer | { readonly ok: false; readonly refusal: Refusal } }
  | { readonly type: "open"; readonly socket: number }
  | { readonly type: "message"; readonly socket: number; readonly message: HostInbound }
  /** `unsent`: what the lost connection's queue still held of what must not be lost (held-over.ts). */
  | { readonly type: "closed"; readonly socket: number; readonly code: number; readonly unsent?: readonly HeldOver[] }
  | { readonly type: "retry" }
  | { readonly type: "make_code"; readonly secondDisplay: boolean }
  /** Only one display is left: no control code is offered, so the one held ends (code-cancel.ts). */
  | { readonly type: "one_display" }
  | { readonly type: "drop"; readonly slot: Slot }
  | { readonly type: "end" }
  | { readonly type: "class_changed" }
  /** The pairing the session was started with is no longer this computer's (ADR 0002 section 8, "Revocation"). */
  | { readonly type: "pairing_ended" }
  | { readonly type: "applied"; readonly slot: Slot; readonly action: CompanionAction; readonly deltaMs: number | null }
  /** The presenter's riders panel (ADR 0007 section 3): Remove, Lock joining, New code. */
  | { readonly type: "drop_rider"; readonly rider: string }
  | { readonly type: "lock"; readonly locked: boolean }
  | { readonly type: "new_join_code" };

export type LiveEffect =
  | { readonly kind: "post_session"; readonly request: number }
  | { readonly kind: "connect"; readonly socket: number }
  | { readonly kind: "hello"; readonly socket: number; readonly token: string }
  /** The host is in: a fresh send budget, `first` ahead of everything (code-cancel.ts), then the state at once. */
  | { readonly kind: "welcomed"; readonly socket: number; readonly first: readonly HostOperation[] }
  | { readonly kind: "joined" }
  | { readonly kind: "send"; readonly message: HostOperation }
  /**
   * The host is in and ends the session: `end` goes out on its own connection, within its send
   * budget, and that connection is kept until the session is ended (main/live/farewell.ts). If it
   * may not have arrived, the token goes to the ender, as in `end_session`.
   */
  | { readonly kind: "end_live"; readonly socket: number; readonly token: string }
  | { readonly kind: "close"; readonly socket: number }
  | { readonly kind: "retry_in"; readonly ms: number }
  | { readonly kind: "cancel_retry" }
  /**
   * Ends on the backend a session the host is not in (still starting, connecting or reconnecting):
   * a connection of its own that sends `hello` with this token, then `end` (main/live/ender.ts).
   */
  | { readonly kind: "end_session"; readonly token: string };

export const OFF: LiveModel = {
  phase: "idle",
  refusal: null,
  ended: null,
  session: null,
  run: null,
  request: 0,
  requests: 0,
  socket: 0,
  sockets: 0,
  attempt: 0,
  lostAt: null,
  places: ["none", "none"],
  code: null,
  codeNote: null,
  cancelPending: false,
  drops: NO_DROPS,
  line: null,
  riders: NO_RIDERS,
};

export interface Step {
  readonly model: LiveModel;
  readonly effects: readonly LiveEffect[];
}
