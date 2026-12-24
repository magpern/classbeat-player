// The desktop shell's entry point: one instance, one hardened presenter window, the room screen's
// window while a class is open, the File menu and the IPC. The shell owns the class clock (ADR 0001); the presenter only shows it.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";
import type { Trusted } from "../core/ipc-policy.ts";
import { accountForClass, watchClassAccount } from "./class-account.ts";
import { createController } from "./controller.ts";
import { enableSandboxUnlessTest, handleLocalScheme, hardenSession, registerSchemes } from "./hardening.ts";
import { registerIpc } from "./ipc.ts";
import { createListController } from "./list/list-controller.ts";
import type { ListController } from "./list/list-controller.ts";
import { registerListHandlers } from "./list/list-handlers.ts";
import { createLocalPlayer } from "./local/local-player.ts";
import type { LocalPlayer } from "./local/local-player.ts";
import { createLocalPlays } from "./local/local-plays.ts";
import { registerMixHandlers } from "./mix/mix-handlers.ts";
import type { MixPlayer } from "./mix/mix-player.ts";
import { setupPlayback } from "./mix/playback-setup.ts";
import { createPlays } from "./mix/plays.ts";
import { setupMix } from "./mix/setup.ts";
import { createFilesState } from "./music-files/files-state.ts";
import type { FilesState } from "./music-files/files-state.ts";
import { registerMusicFilesHandlers } from "./music-files/handlers.ts";
import { answerLocalRequest } from "./music-files/local-response.ts";
import { setupMusicFiles } from "./music-files/setup.ts";
import { openClassFile } from "./list/open-class-file.ts";
import { installMenu, setRoomItemEnabled } from "./menu.ts";
import { pickClassFile } from "./open-file.ts";
import { electronBlocker } from "./electron-blocker.ts";
import { createKeepAwake } from "./keep-awake.ts";
import { roomCloses, roomMayOpen } from "../core/room/lifecycle.ts";
import { NO_REMOTE } from "../core/room/remote.ts";
import type { RoomRemote } from "../core/room/remote.ts";
import { registerRoomHandlers } from "./room/room-handlers.ts";
import { createRoomWindow } from "./room/room-window.ts";
import { registerLiveHandlers } from "./live/live-handlers.ts";
import type { LiveService } from "./live/live-service.ts";
import { quitAfterLive } from "./live/quit.ts";
import { liveRoomRemote } from "./live/room-remote.ts";
import { setupLive } from "./live/setup.ts";
import { setupPairing } from "./pairing/setup.ts";
import type { PairingService } from "./pairing/service.ts";
import { selectMusic } from "./select-music.ts";
import { credentialOf } from "./sync/link.ts";
import { setupSync } from "./sync/setup.ts";
import type { SyncService } from "./sync/service.ts";
import { registerUpdateHandlers } from "./update/update-handlers.ts";
import { setupUpdates } from "./update/setup.ts";
import type { UpdateService } from "./update/service.ts";
import { secureWebPreferences } from "./web-preferences.ts";
import { PRESENTER_SIZE } from "./window-size.ts";

const DIST = __dirname;
const APP_DIR_URL = `${pathToFileURL(DIST).href}/`;
const PRESENTER_FILE = join(DIST, "presenter.html");
const PRESENTER_URL = pathToFileURL(PRESENTER_FILE).href;
const LIST_FILE = join(DIST, "classlist.html");
const LIST_URL = pathToFileURL(LIST_FILE).href;
const ROOM_FILE = join(DIST, "room.html");
const PRESENTER_PRELOAD = join(DIST, "preload.cjs");
const ROOM_PRELOAD = join(DIST, "room-preload.cjs");

// The one window: it shows the class list first, and the presenter once a class is started.
let presenter: BrowserWindow | null = null;
let list: ListController | null = null;
let pairing: PairingService | null = null;
let sync: SyncService | null = null;
// The phone remote: off until the instructor starts it, in the presenter or on the room screen, and only for the open class run.
let phoneRemote: LiveService | null = null;
// Tells of a newer version outside a class only (ADR 0014); it downloads and installs nothing.
let updates: UpdateService | null = null;
// The follower is chosen by platform; it asks the system nothing until the instructor picks Follow.
const music = selectMusic(process.platform);
const keepAwake = createKeepAwake(electronBlocker);
// A local class on the manual clock tells the presenter why (core/music-files/music-notice.ts); the room frame never carries it.
const controller = createController(undefined, music.reader, music.transport, () => localPlayer?.notice() ?? null);

const live = (): BrowserWindow | null => (presenter && !presenter.isDestroyed() ? presenter : null);
// The room screen's own window: it opens with every class that opens, and closes with the class.
// Its <audio> plays a cached mix through `cbp-mix:` with a play id bound to it (ADR 0013 section 5).
const plays = createPlays();
let mixPlayer: MixPlayer | null = null;
// Its two local <audio> play the instructor's own files through `cbp-local:`, one play id per song (ADR 0017 section 3).
const localPlays = createLocalPlays();
let localPlayer: LocalPlayer | null = null;
// The class list's files state (ADR 0017 section 2); the folder window's answer reaches it from the music files service.
let filesState: FilesState | null = null;
const room = createRoomWindow({
  file: ROOM_FILE,
  url: pathToFileURL(ROOM_FILE).href,
  preload: ROOM_PRELOAD,
  presenter: live,
  mixLine: () => mixPlayer?.line() ?? null,
  closed: (id) => {
    if (mixPlayer === null) plays.endFor(id);
    else mixPlayer.roomClosed(id);
    if (localPlayer === null) localPlays.endFor(id);
    else localPlayer.roomClosed(id);
  },
});
// The room window's phone-remote slot: absent until the live client is set up, then joined to it
// (#202). Its Phone remote button is the instructor's request; nothing starts it by itself.
let remote: RoomRemote = NO_REMOTE;
const pinned = (): boolean => sync?.playing() ?? false;
// Whether the main window is on the class list, as the shell asked for it: set when the shell starts
// a page load, so a command right after "Class list" already sees the list (the URL changes only
// when the load commits). A navigation the shell did not ask for updates it when it commits.
let onList = true;
let requested: string | null = null;
const onListPage = (): boolean => onList;
const pageUrl = (url: string): string => url.split(/[?#]/, 1)[0] ?? "";
// File > Show the room screen is enabled exactly when it would open the room window.
const refreshRoomItem = (): void => setRoomItemEnabled(roomMayOpen(controller.snapshot().doc !== null, onList, pinned()));

function showPage(file: string): void {
  const win = live();
  if (!win) return;
  requested = pathToFileURL(file).href;
  onList = requested === LIST_URL;
  refreshRoomItem();
  void win.loadFile(file);
}
function committed(url: string): void {
  if (requested !== null && pageUrl(url) !== requested) return;
  requested = null;
  onList = pageUrl(url) === LIST_URL;
  refreshRoomItem();
}
function showPresenter(): void {
  showPage(PRESENTER_FILE);
  // "Back to the class" after the room window was closed by hand opens it again.
  if (controller.snapshot().doc !== null) room.open();
}
// File > Show the room screen: opens a room window closed by hand again, while the class is open.
function showRoom(): void {
  if (roomMayOpen(controller.snapshot().doc !== null, onListPage(), pinned())) room.open();
}
function showList(): void {
  showPage(LIST_FILE);
  if (roomCloses(true, pinned())) room.close();
}

// End class, from the room window: the phone remote ends, the pin ends and the class list comes
// back, so the room window closes with the class (showList). Nothing is sent to the music app.
function endClass(): void {
  remote.stop();
  list?.release();
  showList();
}

// The open class closed by itself (class-account.ts): as End class, but a class list already shown stays as it is.
function classClosed(): void {
  if (!onListPage()) return endClass();
  list?.release();
  room.close();
}

async function openClass(): Promise<void> {
  const win = live();
  if (!win || list === null) return;
  const l = list;
  await openClassFile({
    pick: () => pickClassFile(win),
    open: (name, text) => controller.open(name, text, null),
    refuse: (message) => controller.refuse(message),
    fileFailed: (e) => l.fileFailed(e),
    dismiss: () => l.dismissFileError(),
    release: () => l.release(),
    showPresenter,
    onList: onListPage,
  });
}

function createPresenter(): void {
  presenter = new BrowserWindow({
    ...PRESENTER_SIZE,
    title: "Class player",
    show: true,
    webPreferences: secureWebPreferences(PRESENTER_PRELOAD),
  });
  // On Windows the constructor's minimum is applied to the outer window, so the content area could
  // shrink by the frame; setMinimumSize takes the outer size, so add the frame to the content minimum.
  const [outerW, outerH] = presenter.getSize();
  const [contentW, contentH] = presenter.getContentSize();
  presenter.setMinimumSize(PRESENTER_SIZE.minWidth + (outerW! - contentW!), PRESENTER_SIZE.minHeight + (outerH! - contentH!));
  presenter.webContents.on("did-navigate", (_e, url) => committed(url));
  presenter.on("closed", () => {
    presenter = null;
    // The class goes with the presenter, and the application quits once both windows are gone.
    room.close();
    // Stopped before the release: the controller's next snapshot would take the blocker again.
    controller.stop();
    keepAwake.release();
    phoneRemote?.stop();
  });
  void presenter.loadFile(LIST_FILE);
}

// Chromium's sandbox for every renderer, unless an unpackaged build has the test-only --no-sandbox
// switch (the e2e tests run without the sandbox helper). Must run before the app is ready.
const goesOn = enableSandboxUnlessTest();
// The mix and local schemes' privileges are fixed before the app is ready (core/mix/scheme-policy.ts,
// core/music-files/local-scheme-policy.ts).
registerSchemes();

if (!goesOn || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const quit = quitAfterLive({
    live: () => phoneRemote,
    exit: () => app.exit(0),
    relaunch: () => app.relaunch(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
  });
  app.on("second-instance", () => {
    // A launch while the quit waits for the phone remote starts the app again after it (#211).
    if (quit.launchedAgain()) return;
    const win = live();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  void app.whenReady().then(() => {
    hardenSession(APP_DIR_URL, [PRESENTER_PRELOAD, ROOM_PRELOAD], (id, wc) => plays.liveFrom(id, wc) !== null, (id, wc) => localPlays.liveFrom(id, wc) !== null);
    const paired = setupPairing();
    pairing = paired;
    const accountNow = (): string | null => credentialOf(paired)?.account ?? null;
    // The instructor's own music files: found by content, and no path ever leaves this process.
    // Built before sync, as its index is wiped by every wipe of the class cache.
    const musicFiles = setupMusicFiles({ account: accountNow, classDocument: (id) => sync?.document(id) ?? null, window: live, picked: () => filesState?.picked() });
    // Keeps the account's classes offline, and the class list shows them.
    sync = setupSync(paired, () => musicFiles.wipe());
    // What the class list says of each local class's files: words from the class document, never anything from the disk.
    const files = createFilesState({ music: musicFiles, document: (id) => sync?.document(id) ?? null, now: () => Date.now() });
    filesState = files;
    // A file is served only for a live play, from the account's index, and a fault stops the audio.
    handleLocalScheme((req) => answerLocalRequest(req, { live: (id) => localPlays.live(id), indexed: (a, sha) => musicFiles.indexed(a, sha), onFault: (id) => localPlayer?.fault(id) }));
    const local = createLocalPlayer({ plays: localPlays, check: (doc) => musicFiles.checkOpen(doc), cancelCheck: () => void musicFiles.cancel(), account: accountForClass(controller, accountNow), roomId: () => room.trusted().roomId, cue: (c) => room.sendLocal(c), align: (ms) => controller.align(ms), now: () => Date.now() });
    localPlayer = local;
    watchClassAccount({ pairing: paired, controller, account: accountNow, localPlays, closed: classClosed });
    // Swedebeat sign-in on the class list page; the token stays in the keychain and this process.
    const mixSetup = setupMix(paired, plays);
    const mix = mixSetup.service;
    list = createListController({ sync, pairing: paired, account: accountNow, open: (name, text, owner) => controller.open(name, text, owner), mix: () => mix.view(), files });
    const trusted = (): Trusted => ({ presenterId: live()?.webContents.id ?? null, presenterUrl: PRESENTER_URL, listUrl: LIST_URL });
    // The class clock reaching its end ends the pin: other classes can start, and a waiting wipe runs.
    controller.onEnded(() => list?.release());
    // Ending while the instructor is on the list closes the class there; on the presenter the room
    // screen stays on "Class Complete" until the instructor leaves it.
    controller.onEnded(() => {
      if (roomCloses(onListPage(), pinned())) room.close();
      refreshRoomItem();
    });
    controller.onOpened(() => room.open());
    // A new class is a new run: the session of the class before ends (ADR 0005 section 2).
    controller.onOpened(() => phoneRemote?.classChanged());
    // Before the room is sent the snapshot, so its link line is current.
    const { player, prefetch } = setupPlayback(mixSetup, plays, controller, room, sync);
    mixPlayer = player;
    controller.watch((s) => local.snapshot(s));
    controller.watch((s) => room.send(s));
    controller.watch(() => refreshRoomItem());
    controller.watch((s) => keepAwake.update(s.view));
    controller.watch(() => phoneRemote?.tick());
    phoneRemote = setupLive(controller, paired);
    const roomRemote = liveRoomRemote(phoneRemote);
    remote = roomRemote;
    // A class opened or closed, or the computer paired or unpaired, can change the slot too.
    controller.watch(() => roomRemote.refresh());
    paired.watch(() => roomRemote.refresh());
    remote.watch((v) => room.sendRemote(v));
    registerRoomHandlers(ipcMain, () => room.trusted(), controller, { endClass, remote, mixReport: (r) => player.report(r), localReport: (r) => local.report(r) });
    registerIpc(controller, trusted, paired, () => list?.release());
    registerListHandlers(ipcMain, trusted, list, { showPresenter, openFile: openClass });
    registerMixHandlers(ipcMain, trusted, mix, list, () => prefetch.check());
    registerMusicFilesHandlers(ipcMain, trusted, files);
    registerLiveHandlers(ipcMain, trusted, phoneRemote);
    // The class gate: a class open in the room and presenter windows, or pinned (updates.md).
    updates = setupUpdates(() => roomMayOpen(controller.snapshot().doc !== null, onListPage(), pinned()));
    registerUpdateHandlers(ipcMain, trusted, updates);
    installMenu({ openClass: () => void openClass(), showList, showRoom });
    createPresenter();
    controller.attach(() => live()?.webContents ?? null);
  });
  // Quitting from the menu skips window-all-closed; a follower's helper must stop either way.
  app.on("will-quit", () => controller.stop());
  app.on("will-quit", () => keepAwake.release());
  app.on("will-quit", () => pairing?.stop());
  app.on("will-quit", () => sync?.stop());
  app.on("will-quit", () => updates?.stop());
  // Last, so the rest has stopped: ends the phone remote's session, waiting a little for it (#205).
  app.on("will-quit", quit.willQuit);
  app.on("window-all-closed", () => {
    controller.stop();
    app.quit();
  });
}
