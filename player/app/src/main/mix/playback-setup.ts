// Joins mix playback to the shell (ADR 0013 section 5): the mix player gets every snapshot before
// the room window does, so the room's link line is current; the `cbp-mix:` scheme answers the live
// play only; the room's reports and its closing reach the player. Call once the app is ready,
// after `hardenSession` and `setupMix`, and before the room window is watched. The mixes the synced
// classes name are downloaded ahead when the classes sync and when the account signs in.
import { accountForClass } from "../class-account.ts";
import type { Controller } from "../controller.ts";
import type { RoomWindow } from "../room/room-window.ts";
import { createMixPlayer } from "./mix-player.ts";
import type { MixPlayer } from "./mix-player.ts";
import type { Plays } from "./plays.ts";
import { handleMixScheme } from "../hardening.ts";
import type { MixSetup } from "./setup.ts";
import { createPrefetch } from "./prefetch.ts";
import type { Prefetch } from "./prefetch.ts";
import type { SyncService } from "../sync/service.ts";

export function setupPlayback(mix: MixSetup, plays: Plays, controller: Pick<Controller, "watch" | "align" | "openClass">, room: Pick<RoomWindow, "trusted" | "sendMix">, sync: Pick<SyncService, "mixes" | "spared" | "named" | "watch" | "oneLook">): { player: MixPlayer; prefetch: Prefetch } {
  const player = createMixPlayer({
    cache: mix.cache,
    plays,
    view: () => mix.service.view(),
    account: accountForClass(controller, mix.account),
    roomId: () => room.trusted().roomId,
    cue: (c) => room.sendMix(c),
    align: (classMs) => controller.align(classMs),
    now: () => Date.now(),
    spared: () => sync.spared(),
    named: () => sync.named(),
  });
  const prefetch = createPrefetch({ cache: mix.cache, view: () => mix.service.view(), account: mix.account, listed: () => sync.mixes(), spared: () => sync.spared(), named: () => sync.named(), oneLook: (fn) => sync.oneLook(fn), open: () => player.openMix() });
  handleMixScheme({ live: (id) => plays.live(id), open: (a, m) => mix.cache.open(a, m), onFault: (id, f) => player.fault(id, f) });
  // A class that opens or ends has the mixes swept, which asks two things of the list: one look answers both.
  controller.watch((s) => sync.oneLook(() => player.snapshot(s)));
  // Sign-in has no event of its own: the sign-in handler and each snapshot check it; it acts only when it changed.
  controller.watch(() => prefetch.check());
  sync.watch(() => prefetch.synced());
  prefetch.check();
  return { player, prefetch };
}
