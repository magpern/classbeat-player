# Screen spec: the class list

Status: proposed in the pull request for issue #116. Design system: [system.md](system.md).
Neighbouring specs: [room-2d.md](room-2d.md) (what Start opens) and [presenter.md](presenter.md)
(wording convention). Reference mock-ups and screenshots: [mockups/](mockups/), files
`class-list-*.html` and `class-list-*.png`, one per state.

## Purpose

The screen the instructor sees before a class, in the computer's own window (plan section 12,
PL4: "class list, offline cache, open a class file"). It answers three questions in this order:
*which class do I teach, is this computer in step with my library, and how do I start.* It
lists the classes cached by sync ([core/sync/](../../player/app/src/core/sync/)), opens a class
file from disk, shows the pairing and sync state, and starts a class, which opens the room
screen and the presenter window.

It is read at arm's length on a laptop or a studio PC, not from across a room, so it follows
the presenter window's convention (presenter.md): sizes in pixels, the room-distance heights
(room-2d.md C1) do not apply, and the same design tokens do.

It is a list of finished classes and nothing more (rule 1): no editing, no reordering, no song
choice, no zone profile, no rider data, no ranking (rule 13).

## Where it sits

- It is the application's first window after start-up. With one class started, the presenter
  window takes the main window's place (presenter.md, PL5); how the instructor gets back to the
  list is the presenter's spec. This spec fixes what the list shows when it is open while a class
  is pinned (state "Class playing", below).
- **Start** opens the room screen in its own window and the presenter in this one. It sends the
  class's id and hash to the shell, which pins that snapshot (`pin` in `sync-model.ts`) before
  anything opens. A pin that is refused (the class changed or was wiped in between) closes
  nothing and starts nothing: the list refreshes and the row is shown as it now is.
- **Open a class file** is the operating system's own file dialog. A file that reads
  (`readClassText` in `core/class-file.ts`) goes straight to the room screen's "before the
  start" state and the presenter, as a snapshot that is **not** in the list, not cached and
  not pinned. A file that does not read leaves the list as it was and shows the message
  (state "Class file not opened").
- **Where the room window goes.** On the display the instructor last moved it to in this session,
  while that display is still connected and is not the presenter's; otherwise on the largest
  display other than the presenter's, in full screen. **With one display** (plan section 3, "One
  screen first", owner 2026-11-13) the room window fills that display in full screen, above this
  window, and takes the keyboard if the application already has it (a class opened while another
  application has the focus leaves that focus where it is). The class runs from the room
  screen's own controls (room-2d.md, "Controls on the room screen"); its End, or Close class,
  brings this window back. This replaces the earlier one-display rule (a 16:9 window beside the
  presenter, never covering it), under which the room window could hide the presenter's Start.
  With two displays the room window is shown without taking the keyboard from the presenter.
  There is no display picker in this version; the instructor moves the window. A room window the
  instructor shrinks by hand is a rehearsal view: room-2d.md's room-distance heights (C1) and its
  720-line minimum do not apply to it, while contrast, overlap and zone checks still do.
- **When the room window closes, and how it comes back.** It closes when the instructor is on the
  class list with no class pinned. While a class is pinned the list offers "Back to the class" and
  the room stays. When the class ends it stays on "Class Complete" for as long as the instructor
  stays in the class; if the class ends while the instructor is on the list, it closes then. A
  class opened from a file is never pinned, so it closes when the instructor returns to the list.
  Closing the presenter closes the room window and quits the application. A room window closed by
  hand comes back with "Back to the class" or with File > "Show the room screen"
  (CmdOrCtrl+Shift+R). That menu item is greyed out whenever the room window may not open (no
  class open, or the instructor is on the list with no class pinned) and enabled otherwise.
- **A change of account** (as built, #1139). When the computer is paired to another account while a
  class of the earlier one is open and not started, that class closes, the room window with it, and
  the class list shows. A class that has started goes on to its end; one that has ended stays until
  it is left (ADR 0002, section 6).

## Content, in priority order

1. **The classes**: one row each, with title, length and when it was updated (the list).
2. **Start**: what the selected class is and the one control that starts it.
3. **Sync and pairing state**: one line, in words, with a marker; a plate when it needs the
   instructor.
4. **Open a class file.**
5. **The filter** (from eight classes) and the count; hidden while the file-error plate is shown
   at 1000×720, so five rows stay whole (four beside the incomplete line, L3).

Items 1 to 4 are visible at once in every state with classes, at every size below. Nothing in
the window is behind a menu.

## Layout

All sizes are CSS pixels of the window's client area. The content column is at most 1280 px
wide, centred; side padding 32 px; vertical order is fixed.

```
+--------------------------------------------------------------------+
| Classes  12 classes                          [ Open a class file... ] |
| (o) Up to date                                                       |
|     Paired as ana@example.com, "Studio PC"                           |
| [ Find a class                              / ]   3 of 42   (8+ only)|
| Class                                         Length   Updated       |
|--------------------------------------------------------------------|
| Thursday threshold                             42:00   Yesterday     |
|   Spotify, 11 songs                                                  |
|[Monday morning endurance]  (selected)          45:00   9 Nov        |
|   Spotify, 12 songs                                                  |
| ...                                  (this region scrolls)           |
|--------------------------------------------------------------------|
| Monday morning endurance                          [ Start class  Enter ] |
| Starting opens the room screen and the presenter window              |
+--------------------------------------------------------------------+
```

| Window client size | Layout | Rows fully visible (12 classes / 42 classes with the filter) |
|---|---|---|
| 1920×1080 | As drawn; column 1280 px, centred | 11 / 10 |
| 1280×800 | As drawn | 7 / 6 |
| 1000×720 (the player's default window less its title bar, and the smallest) | As drawn | 6 / 5; 5 rows is the minimum when a plate is shown (expired, file error), 4 with the file-error plate and the incomplete line |

The class list keeps the presenter's minimum window size, 1000×720, because both use the same
window; nothing smaller is a design size. The shell sets that minimum (#123, merged in #126).

| Region | Content | Behaviour |
|---|---|---|
| Header | "Classes" (Big Shoulders 800, 40 px), the count in grey, "Settings" (Ctrl+, or Cmd+,) and "Open a class file…", each with its shortcut | "Settings" is absent, not disabled, while a class is open ([updates.md](updates.md), "The class gate"); the rest always there; the count is the number of cached classes, or "1 class" |
| Status | A marker and one line of words, a grey detail line; or a white plate with a button | See "States" |
| Filter | A text field and, once typed in, "n of N" | Only from 8 classes; absent otherwise; hidden while the file-error plate is shown at 1000×720, so five rows stay whole (four beside the incomplete line, L3) |
| List header | "Class", "Length", "Updated" in grey 14 px | Fixed, outside the scrolling region |
| List | Rows, sorted by title A to Z | The only region that scrolls (always-visible scroll bar, `scrollbar-width: auto`) |
| Footer | The selected class's title (at most two lines, then an ellipsis; the full title is in its row) and the Start button | Fixed; absent where there is no list |

Rows grow with their content: a title may take up to four lines before it would be cut (the worst
case, 80 wide capitals, takes
three at 1000 px wide: mock-up "Long titles"). Nothing else changes size.

### A row

```
Title of the class, up to 80 characters, wrapping                 42:00   Yesterday
Spotify, 11 songs   [Playing now]  [Newer version after this class]
```

| Element | Face and size | From |
|---|---|---|
| Title | Atkinson 700, 22 px, light-1 | `document.class.title` |
| Second line | Atkinson 400, 16 px, light-2: "Spotify, 11 songs", or "Swedebeat, 9 songs", or "Manual clock, no music" when `music.source` is `none` | `document.music.source`, `document.songs.length` |
| Length | Big Shoulders 600, 26 px, right-aligned, `m:ss` or `h:mm:ss` (`clockText`, core/format.ts) | `document.class.length_ms`. A class of a format major this player does not know has its shape unread: a missing or empty title shows **"Untitled class"** and a missing or invalid length shows **0** (`0:00`), as built in #948 (`newerMajor` in `core/sync/class-list.ts`); the row says it needs a newer player |
| Updated | Atkinson 400, 16 px, light-2: "Today", "Yesterday", "9 Nov", and with the year when it is not this year ("14 Dec 2025"); the device's local date | the class's `published_at` |
| Tags (only on the pinned row) | Atkinson 700, 14 px, outlined, light-1 | `SyncView.pinned` |

A class with `sport: "running"` (PL10) gets the word "Running" first in its second line.
Nothing on a row is coloured: hue means a planned zone and nothing else (rule 7), and this screen
carries no zone.

**Selected row:** a 6 px white bar on its left edge and the raised background (`--stage-raised`);
with the keyboard focus in the list it also has a 3 px white outline. Selection is never colour
alone.

**Order:** title A to Z, compared without regard to case or accents; equal titles by id. No
row is ever moved because of when it was updated, started or played. The order does not change when
a sync adds or updates a class, except that
the class appears where its title puts it; the selection stays on the same class (by id), and
the row is scrolled into view only when the instructor moved the selection.

**Filter:** a case- and accent-insensitive "contains" on the title. It narrows the list as typed;
the count reads "3 of 42". No match: the panel in the mock-up "Filter with no match" replaces
the list and the footer.

## States

The body is chosen in this order: (0) cache unreadable (`unavailable`), (1) cache being wiped, (2)
pairing in progress, (3) not
paired, (4) paired. In (4) the status line follows `SyncView.status`. The marker shapes are
white and carry no hue: a filled circle for "fine", a hollow circle for "working", a hollow
square for "away" (a normal state with no action). A **white plate with black text** is for the
states that need the instructor (the system's only alert form, as on the room screen).

| State | Data | Status line (sentence case, no full stop, presenter.md) | Body | Mock-up |
|---|---|---|---|---|
| Up to date | `status: synced` | Filled circle, "Up to date" (the class list is in sync; it says nothing about the player's own version, which the update notice reports separately, [updates.md](updates.md)), detail "Paired as *email*, “*device*”" (the device name only when there is one) | List, footer | [synced](mockups/class-list-synced.html) |
| Syncing, with classes | `status: syncing`, `classes > 0` | Hollow circle, "Syncing", detail "Checking for new and changed classes" | List, footer: classes start while syncing | [syncing](mockups/class-list-syncing.html) |
| First sync | `status: syncing`, `classes: 0`, the list is complete and no sync has had a result since the app started or was paired ("A sync moves nothing") | Hollow circle, "Syncing", detail "Paired as *email*, “*device*”" | Panel "Getting your classes" | [first sync](mockups/class-list-first-sync.html) |
| Offline | `status: offline` | Hollow square, "Offline", detail "Showing the classes saved on this computer. Trying again later." (with no class listed the first sentence changes, see "Saved classes in a status line"). Not a plate: offline is a normal state (plan, "Offline") | List, footer; with none, the panel of the list | [offline](mockups/class-list-offline.html), [no classes](mockups/class-list-offline-empty.html), [no classes, incomplete](mockups/class-list-offline-incomplete-empty.html) |
| Refused or failing | `status: waiting` (a 429 with its Retry-After, a 5xx, or an answer the player does not understand). Also, on the desktop, after a sync that otherwise went well while a class is not answered for (#1208) | Hollow square, "Sync is waiting", detail "The server is busy or not answering well. Trying again later. Saved classes still play." (with no class listed the last sentence goes, see "Saved classes in a status line"). No number of seconds is shown | List, footer; with none, the panel of the list | [waiting](mockups/class-list-waiting.html), [no classes](mockups/class-list-waiting-empty.html) |
| A class could not be saved | `status: waiting` because the sync's last write to disk failed ("A class that could not be saved") | Hollow square, "Sync is waiting", detail "The classes could not be saved on this computer. Trying again later." | List, footer; with none, the panel of the list | None: the look of "Refused or failing" |
| Saved classes cannot be read | `status: unavailable` (a local disk fault reading the cache; the files are kept and the read is retried with the fault backoff, #121); `classes: 0`. Also after the load, when the folder or every class file cannot be read ("A class file that cannot be read on the desktop") | **Plate** "The saved classes could not be read", detail "They are still on this computer. Trying again soon. You can still open a class file." | Panel "Classes not available": "Nothing was deleted. If this stays, restart the player or check the computer's disk." No list, no Start; Open a class file still works. It never says "no classes" or offers pairing: the classes are there | [unavailable](mockups/class-list-unavailable.html) |
| Saved classes cannot be reached (lasting) | `status: unavailable` with `SyncView.unavailable: "lasting"`: the read failed with a fault that reading again finds unchanged (`ENOTDIR`, `EISDIR`; `core/sync/fault-policy.ts`), shown from the first failed read; the read is still retried; `classes: 0` | **Plate** "The saved classes cannot be reached", detail "They are still on this computer, but the player cannot reach them. Restart the app; if it keeps happening, reinstall it." | Same panel as above: "Classes not available": "Nothing was deleted. If this stays, restart the player or check the computer's disk." No list, no Start; Open a class file still works | unavailable-lasting (screenshot state) |
| Pairing ran out | `status: expired`; `PairingView.paired.pairAgain` | **Plate** "The pairing with *email* has run out", detail by whether a class is listed, see "A pairing that ran out" (with a class: "Pair again to get new and changed classes. Saved classes still play."), button "Pair again" | With a class: list, footer (the cache is kept). With none: the panel of the list, see "A pairing that ran out" | [expired](mockups/class-list-expired.html), [no classes](mockups/class-list-expired-empty.html), [no classes, incomplete](mockups/class-list-expired-incomplete-empty.html) |
| Not paired | `PairingView.unpaired`, no message | Hollow square, "Not paired", detail "Your classes are on the player website. Pair this computer to bring them here." | Panel "No classes on this computer", primary "Pair this computer" | [not paired](mockups/class-list-not-paired.html) |
| Asking for a code | `PairingView.starting` | Hollow circle, "Asking the server for a code…" | Panel, Cancel (Esc) | [asking](mockups/class-list-pairing-start.html) |
| Pairing | `PairingView.waiting` | Hollow circle, "Waiting for the code to be confirmed on the website", detail "The pairing page was opened in your browser" | The code at 76 px (it is typed on another device), the page address, three steps, "The code runs out in m:ss" from `secondsLeft`, "Open the page again", Cancel (Esc) | [pairing](mockups/class-list-pairing.html) |
| Unpaired on the website | `PairingView.unpaired` with `message` (`revoked_on_site`, or any other `NOTICE_TEXT`) | **Plate** with the notice text verbatim from `NOTICE_TEXT`; for `revoked_on_site` and `unpaired` a detail "The classes saved here were removed." | Panel "Pair this computer to get your classes", primary "Pair this computer" | [revoked](mockups/class-list-revoked.html) |
| Cache being wiped | `wipePending` | Hollow circle, "Clearing the saved classes", detail "This computer was unpaired. The classes saved here are being removed." | Panel "One moment": "Nothing can start until this is done. You can still open a class file." No list, no Start, no pairing button until it is done | [wiping](mockups/class-list-wiping.html) |
| Empty | `status: synced`, `classes: 0` | As "Up to date" | Panel "No classes yet": "Classes you send to the player appear here." and, only under "Up to date" and during a sync that began from it, "The list checks again every 5 minutes." (`SYNC_EVERY_MS`, see "Saved classes in a status line"), "Open a class file…". It stays while a later sync runs ("A sync moves nothing") | [empty](mockups/class-list-empty.html) |
| Long list | `classes ≥ 8` | As the state of the sync | Filter, scrolling list, a scroll bar that is always visible | [long list](mockups/class-list-long-list.html) |
| Filter with no match | filter text, no rows | unchanged | Panel "No class matches “*text*”": "Check the spelling, or press Esc to clear the filter." | [no match](mockups/class-list-no-match.html) |
| Long titles | 80-character titles, wide capitals, one unbroken word | unchanged | Rows grow to the lines they need; footer clamps to two lines | [long titles](mockups/class-list-long-titles.html) |
| Class playing | `SyncView.pinned` is set | As the state of the sync | The pinned row, in its own A to Z place, marked "Playing now" and carrying the bar and outline of the selection (it is not moved to the top), with "Newer version after this class" when `after: "newer"` or "Removed: plays to the end" when `after: "removed"`; every other row greyed (light-2) and not startable; the footer button reads "Back to the class" and the line under the title "Other classes can start when this one has ended" | [class playing](mockups/class-list-pinned-newer.html) |
| Class could not be updated | The server answered `unusable` for the class (#113) and a verified copy of it is cached: it is skipped, the older copy stays and nothing is marked newer. The cue is kept across a restart (see "Data"). On the desktop also while the server does not answer for the class (#1208) | As the sync leaves it: "Up to date", or on the desktop "Sync is waiting" while the server does not answer for the class | That row's second line carries the outlined tag "Could not be updated: older copy shown"; the class still starts, as the copy it is. The tag goes when a later sync keeps a verified version of that class, or the server removes it, or the cache is wiped, unpaired or changes account. It does not go on an empty change page, nor on a restart. No ranking, no rider data, no count of failures | [not updated](mockups/class-list-not-updated.html) |
| List incomplete, with classes | A class the server returned was rejected as `unusable` and **no verified copy of it is cached**, or a saved class is damaged ("A damaged saved class"), or on the desktop its file could not be read after the load ("A class file that cannot be read on the desktop"), and at least one row is listed. Which words show depends on the status, see "A list that is incomplete" | With status "synced": hollow square, **"List incomplete"**, detail "Not every class could be loaded. The classes shown still play.", in place of "Up to date". With any other status the status line keeps its own words and the same line sits under it | The rows, footer and Start exactly as without it. No row, tag, title, id or count stands for the class that failed | [incomplete](mockups/class-list-incomplete.html), [with offline](mockups/class-list-incomplete-offline.html) |
| List incomplete, no classes | As above, and no row is listed. While a sync runs the status line says "Syncing" and the panel stays ("A sync moves nothing") | Status "synced": hollow square, **"List incomplete"**, detail "Paired as *email*, “*device*”". Any other status keeps its own words, with no second line | Panel **"The class list is incomplete"**: "Not every class could be loaded, and none is shown yet. A class appears here once it loads correctly." and "Open a class file…". It takes the place of "No classes yet", which is only for a list that is empty and complete | [incomplete, no classes](mockups/class-list-incomplete-empty.html) |
| Class needs a newer player | The class has a music source or a format major this player does not know (#917, #931; the same tests that stop the class playing, so the list never offers what Start cannot do) | As the sync leaves it; this state changes nothing there | That row's meta line (the second line, where the source and song count usually are) reads "This class needs a newer version of the player", in the same 16 px light-2 type, with no tag and no marker. The row stays selectable and keeps its title, length and date. When it is selected, the footer detail reads the same sentence and Start is disabled (see "A class that needs a newer player"). Nothing else on the screen changes | [needs newer](mockups/class-list-needs-newer.html) |
| Class file not opened | a failed read | A **second plate** under the status: the message (`INVALID_MESSAGE`, `NOT_JSON_MESSAGE`, `TOO_LARGE_MESSAGE` or `NEWER_VERSION_MESSAGE`), the file's name, up to five `details` lines, "Close" (Esc) | The list as it was | [file error](mockups/class-list-file-error.html) |

Notes on the states:

- **Sync never hides a class.** Offline, waiting and expired leave the list whole and every
  class startable; only the server's own word removes a class (`sync-model.ts`).
- **Pairing takes the whole body** while it is going, over a cached list too (pairing again
  after an expiry). Cancel (Esc) returns to the list as it was.
- **A newer version of a class** is never applied under a running class (plan, "A class being
  played is pinned"). The list shows it only on the pinned row, as above; every other class
  simply shows its newest cached version.
- Status changes are said once, through the page's one live region ("What a screen reader is
  told").

### A list that is incomplete

The state is a fact about the library, not about a row. It is one boolean (`SyncView.incomplete`)
that is separate from the status word: the status word does not change, and the screen derives its
words from both. It is not a plate: the instructor has nothing to do in the player, so the marker is
the hollow square of "away" and the words carry the meaning (L5).

**One answer for each combination** (paired, so that the list or its panel is the body; with the
cache unreadable, being wiped, pairing or not paired, the body is the existing one and the state
shows nothing):

| Status | With rows | No rows |
|---|---|---|
| synced | Status line "List incomplete", detail "Not every class could be loaded. The classes shown still play." | Status line "List incomplete", detail "Paired as …"; panel "The class list is incomplete" |
| syncing | "Syncing" as it is; second line "List incomplete" with the rows detail | "Syncing" and the panel "The class list is incomplete", which stays until the sync has a result ("A sync moves nothing") |
| offline, waiting | Own status line; second line with the rows detail | Own status line; panel "The class list is incomplete"; no second line |
| expired | The plate in its place; second line under it with the rows detail | The plate (its detail with no rows: "A pairing that ran out"); panel "The class list is incomplete"; no second line |

No marker: every cell is the existing state ("Up to date", "No classes yet" and so on).
"The classes shown still play" is written only where a row is shown.

- **Never shown.** No title, id, length, date, source or any other content of the rejected class; no
  placeholder or dimmed row; no count of failures, so the words say "not every" and never "a class"
  or "2 classes". The header count stays the number of cached classes.
- **Second line.** The same marker, a 20 px bold line and a 16 px detail as the status line, 6 px
  under it. At 1000×720 with a plate it takes the plate's budget: at least five whole rows remain, and four
  where the file-error plate is shown as well (L3).
- **Placement.** Status line and panel sit where the states they replace sit at 1920×1080, 1280×800
  and 1000×720. With rows the second line has its place in every status while the state lasts ("A sync
  moves nothing").
- **Focus.** Initial focus follows the existing rule: the list with rows; with none, the panel's
  button "Open a class file…". The state never takes the focus.
- **Screen reader.** The status line is said through the page's one live region, so "List
  incomplete. Not every class could be loaded." is said once when the state starts and not again
  until it ends; the second line is in the same region. The marker is `aria-hidden`. The panel's
  heading is a level 2 heading and its text an ordinary paragraph; nothing is `role="alert"`. When
  the state ends the region says the new status ("Up to date"), once.
- **Screen reader, with no rows.** With a status that keeps its own words (offline, waiting, a pairing
  that ran out), the region says those words and then the same sentence, once ("Offline. List
  incomplete. Not every class could be loaded."; with the plate, its heading first), and after that
  the status words alone. A sync at the app's start over an incomplete list with no rows is what the
  page opens on: it is read where it stands and not said ("What a screen reader is told"). No new
  words. Both apps do this. The desktop says the sentence above; the phone says it in its own words,
  the no-classes detail line of "The phone's class list", which stays while a sync runs.
- **It clears** only when the affected class is verified by a later sync, or removed by the server
  (including a completed full resync that no longer lists it), or on wipe, unpairing or an account
  change. An empty change page does not clear it, and neither does a restart (see "Data"). For a class
  file that could not be read on the desktop it also clears at the first read of the list that reads it.

### A sync moves nothing

**A sync that starts or ends moves no key, filter or row**, on the desktop and on both phones. What
its result changes may move things: a row that arrives, changes or goes, the list becoming or ceasing
to be incomplete, or a plate that now needs the instructor (the pairing ran out, the saved classes
cannot be read).

| Rule | Desktop | Phones |
|---|---|---|
| With rows, while the list is incomplete, the second line keeps its place in every status, with or without text | Under the status line. With "Up to date" replaced by "List incomplete" the place is empty; while syncing it holds the second line. It is exactly as tall as that line, shows nothing, and a screen reader skips it ([mock-up](mockups/class-list-incomplete.html)). | The detail line holds the same words before, during and after |
| With no rows, the cue stays while a sync runs | The panel "The class list is incomplete" stays, with its key, until the result, and the header keeps the count it had before the sync. Also at the app's start, when what is saved is incomplete. | The no-classes detail line stays, so the rider-mode key does not move |
| With no rows and a complete list, the last result's panel stays while a sync runs | "No classes yet" stays as it was, with its sentences ("checks again every 5 minutes" too, where the sync began from "Up to date"), its key and the header count. "Getting your classes" is only for a sync with no result before it since the app started or was paired, or since the saved classes were wiped or changed account | No panel: nothing to do |
| The key on the status row does not depend on the status words | No key there | "Unpair this phone" has its own full-width line under the words in **both** orientations ([mock-up](mockups/app-instructor-start.html)). |
| A plate that is shown stays while a sync runs | No sync runs while the pairing has run out | The plate stays |

Where a long email or device name makes "Paired as …" take two lines, the status line keeps that
height while the sync runs; with no rows the line a sync ends with keeps it too. A first sync keeps
the height of the line it ends in when it succeeds. **Accepted limit:** with a very long "Paired as",
a first sync with rows that ends in Offline or "Sync is waiting" moves the rows one line, once.

The second line's place is kept only while the list is incomplete. Kept always, it would cost a row in
every list and leave four whole rows at 1000×720 beside the plates that leave five. So the rows move
once when the list becomes incomplete and once when it is complete again. While the list is
incomplete and the file-error plate is shown, at least four whole rows stay at 1000×720 (L3).

**Checked by** screenshots before, during and after a sync, at each size of each app, for: rows and
incomplete, rows and complete, no rows and incomplete, no rows and complete (#1213 AC4, #1209 AC5).
Every key, the filter and every row has the same position in all three where the result changes
nothing.

### A damaged saved class

A saved class is **damaged** when its file is read and is not the class that was saved: it does not
parse, or it does not check out (on the desktop, the hash it was kept with). A file that cannot be
read at all is not damaged: nothing was learned about it ("Classes that could not be read, on the
phones"; "A class file that cannot be read on the desktop").

**As built on the desktop** (#1208), a saved class also counts as damaged when its file is gone, is
another version or names another account. It is found when the list is read or the class is opened; a
class found at Start does not start, its row goes and the cue shows. Nothing watches the folder. At the
start, a class in the saved list of held classes counts as damaged when its file is gone or has another
hash (#1214); a whole class file that is not in that list is held. If any file cannot be read, the whole load
fails and nothing is decided.

**It counts as a class that could not be loaded**, on the desktop, Android and iOS alike:

- **Not listed, never served.** No row or key, and it is not in the header count, not startable and
  its document not used. An older-copy tag it had goes with the row.
- **The incomplete cue**, with the words and the answers of "A list that is incomplete" and "The
  phone's class list". No new words.
- **Also when every saved class is damaged:** the list is then "No rows" and incomplete. It is not
  "No classes yet", not "No classes are saved on this computer" or "phone", and not the "could not
  be read" plate. A pairing that ran out says "Pair again to get your classes."
- **The next sync asks for it again**, by its id, also when the change page is empty. The mark is kept
  across a restart. A sync that is offline, refused or stopped leaves the cue; a pairing that ran out
  asks only after "Pair again".
  On the desktop a class whose asking fails waits on its own, 30 seconds doubling to 30 minutes (a
  longer Retry-After counts). The changes are still asked for every 5 minutes.
- **It clears** when the class is saved anew or removed by the server, or the cache is wiped or changes
  account. If the server's answer cannot be loaded either, it stays as any class that could not be
  loaded. One such class never holds up the others.
- **The mark is one account's.** It never survives a change of account.

### A class file that cannot be read on the desktop

**When the list is loaded** (at start-up, or when a failed load is tried again), any file or folder
that cannot be read fails the whole load: the plate of "States", no list.

**After the list has loaded**, a class file that cannot be read (a disk fault):

| What can be read | Screen |
|---|---|
| Other classes can | No row for that class and no plate; the incomplete cue of "A list that is incomplete". The header counts the rows |
| No class can, or the class folder cannot | The plate "The saved classes could not be read" and its panel, as in "States" ("cannot be reached" when every fault is a lasting one). No cue |

- **Nothing is deleted or marked, and nothing is fetched again** for it. It is not damaged. A damaged
  file was read, so damaged files beside unreadable ones, with none to list, give the panel "The class
  list is incomplete" and no plate, as on the phones.
- **It is listed again when the file can be read.** While a file is unread, the app reads the list again
  by itself after 30 seconds, doubling to at most 30 minutes, also when the pairing has run out. That
  keeps the plate's "Trying again soon" true. The cue or plate goes at the first read that works.
- **A class being played keeps its row**, from what was taken at Start, with "Playing now" and "Back to
  the class", and is not tagged "Removed". While it plays there is no plate: any other unread class
  gives the cue.
- **A damaged or lost file of the class being played** (as built): it plays on and keeps its row, with
  no "Removed" and no cue. The fetched copy takes over; if it cannot be fetched, the cue comes when the
  class ends.

### A class that could not be saved

Desktop only. The sync stops when a write to disk fails: keeping a class, removing one, or writing the
cursor. The status is "Sync is waiting" and the detail is **"The classes could not be saved on this
computer. Trying again later."** It is not a plate. A refusal or fault of the server keeps the detail
it has ("Saved classes in a status line"). While the account is not known, nothing is written and the
status stays "Syncing".

**"Trying again later" is true** (`core/sync/sync-model.ts`): a failed write ends the run like an
unexpected answer, and a timer starts the next one by itself, after 30 seconds and doubling to at most
30 minutes. The view tells a failed write from a server fault by one boolean (`SyncView.unsaved`),
which holds no id or path and is false again when the next sync starts.

The detail is the same with and without a class listed, as it says nothing about what is saved:

| Class listed | List incomplete | Status line | Body |
|---|---|---|---|
| yes | no | "Sync is waiting" and the detail above | The list |
| yes | yes | The same, and the second line of "A list that is incomplete" | The list |
| no | no | The same | Panel "No classes yet", without the sentence about checking again |
| no | yes | The same | Panel "The class list is incomplete"; no second line |

A pairing that ran out, a failed read and a wipe come first, as for any status.

### A pairing that ran out

The plate's heading ("The pairing with *email* has run out", "The pairing has run out" on the phone)
and its key ("Pair again") never change. Only the detail does, because "Saved classes still play"
is true only where a class is listed. **The sentence about saved classes appears only when at least
one class is listed** (`ListView.rows` on the desktop, `ClassList.classes` on the phone; a filter that matches
none does not count: the classes are still saved).

The detail has three forms. `{place}` is "computer" on the desktop and "phone" on Android.

| Detail | When |
|---|---|
| "Pair again to get new and changed classes. Saved classes still play." | At least one class is listed |
| "Pair again to get your classes. No classes are saved on this {place}." | No class is listed and the list is complete |
| "Pair again to get your classes." | No class is listed and the list is incomplete: the incomplete cue already says that none is shown, so the plate does not say it again |

**One answer for each combination** (status `expired`, or `PairingView.paired.pairAgain`; the plate
takes the place of the status line on both):

| Class listed | List incomplete | Plate detail | Incomplete cue | Desktop body | Android page |
|---|---|---|---|---|---|
| yes | no | with classes | none | The list and footer | Class keys |
| yes | yes | with classes | Second line under the plate, "List incomplete" with the rows detail ("A list that is incomplete") | The list and footer | Detail line under the plate, the rows detail; class keys |
| no | no | "...No classes are saved on this {place}." | none | Panel "No classes yet" as it is | The plate alone, no class key |
| no | yes | "Pair again to get your classes." | Desktop: no second line, the panel carries it. Android: the detail line under the plate, the no-classes detail | Panel "The class list is incomplete" | Plate, then the no-classes detail line; no class key |

**As built**, both apps give these answers (`core/list/states.ts` and `core/list/screen.ts` on the
desktop, `modes/classes.ts` and `instructor.ts` on the phones).

- On the desktop's "no / no" row the plate stands where the status line would, and the panel under it
  is "No classes yet" without the sentence about checking again: while the pairing has run out the app
  does not ask (see "Saved classes in a status line").

On the desktop a plate that stands in the status line's place is said by its heading only; every
other plate, and every plate on the phone, by its heading and its detail ("What a screen reader is
told"). On the phone the
status line stays in the page, empty and without a place, while the plate shows. The status "List
incomplete" is still said once, as in "A list that is incomplete".

Mock-ups, only where the look differs: [no classes](mockups/class-list-expired-empty.html) and
[no classes, incomplete](mockups/class-list-expired-incomplete-empty.html) on the desktop,
[no classes](mockups/app-instructor-start-expired-empty.html) and
[no classes, incomplete](mockups/app-instructor-start-expired-incomplete-empty.html) on the phone.
With classes, the existing [expired](mockups/class-list-expired.html),
[expired, incomplete](mockups/app-instructor-start-expired-incomplete.html) and
[expired, phone](mockups/app-instructor-start-expired.html) stand unchanged.

**Other plates and lines that mention saved classes, checked for the same fault** (a sentence about
saved classes written over a list that may have none):

| Where | Words | Same fault? |
|---|---|---|
| Desktop, Offline | "Showing the classes saved on this computer. Trying again later." | Yes, with no class listed. Fixed in "Saved classes in a status line" |
| Desktop, Refused or failing | "...Trying again later. Saved classes still play." | Yes, with no class listed. Fixed in "Saved classes in a status line" |
| Desktop, panel "No classes yet" | "The list checks again every 5 minutes." | Yes: true only under "Up to date" and during a sync that began from it. Fixed in "Saved classes in a status line" |
| Android, Offline and Sync is waiting | Own words, no detail about saved classes (`STATUS_WORDS`) | No |
| Desktop, A class could not be saved | "The classes could not be saved on this computer." | No: it says what failed, not what is held |
| Desktop and Android, List incomplete | "The classes shown still play." | No: written only where a row or key is shown (already in the spec and the code) |
| Desktop, Saved classes cannot be read | "They are still on this computer." | No: the files are kept and the read is tried again. The phones say nothing about the classes being there ("Classes that could not be read, on the phones") |
| Desktop, Unpaired on the website; Cache being wiped; Android, Unpair this phone? and Unpaired on the website | "The classes saved here were removed / are being removed", "The classes saved on this phone are removed..." | No: they say what was done or will be done, not what is held |
| Desktop, Swedebeat plates | "The mixes saved on this computer..." | No: another subject (mixes), see swedebeat.md |
| Website, Account deleted | "Devices remove their saved classes the next time they connect" | No: a fact about devices in general (site.md) |

### Saved classes in a status line

The same rule as for the plate that ran out: **a sentence about saved classes is written only where a
class is listed**. This section settles the desktop's Offline and Refused or failing details and the
panel "No classes yet". `{place}` is "computer". Android has no such words (`STATUS_WORDS` has no
detail for offline and waiting, and the page has no "No classes yet" panel), so it does not change.

**Offline and refused or failing, by whether a class is listed and the list is incomplete** (a failed
write to disk has its own detail, "A class that could not be saved"):

| Class listed | List incomplete | Offline detail | Sync is waiting detail | Body |
|---|---|---|---|---|
| yes | no | "Showing the classes saved on this computer. Trying again later." | "The server is busy or not answering well. Trying again later. Saved classes still play." | The list |
| yes | yes | As above, and the second line of "A list that is incomplete" | As above, and the second line | The list |
| no | no | "No classes are saved on this computer. Trying again later." | "The server is busy or not answering well. Trying again later." | Panel "No classes yet" (below) |
| no | yes | "Trying again later." (the panel says that none is shown, so the detail does not say that none is saved) | "The server is busy or not answering well. Trying again later." (nothing about saved classes was in it to drop) | Panel "The class list is incomplete"; no second line |

Only the first sentence of the offline detail changes, and only the last sentence of the waiting
detail goes: "Trying again later." stays because the app does ask again (below). Nothing is left
empty, so the fallback "No classes are saved on this computer." is not needed.

**The panel "No classes yet"** (no class and the list complete; under the status line "Up to date",
"Syncing", Offline or "Sync is waiting", or under the plate of a pairing that ran out) always says "Classes you send to the player appear here." and has "Open a class file…". Its
second sentence, "The list checks again every 5 minutes.", is written **only under "Up to date" and
during a sync that began from "Up to date"**, so that it does not come and go with each sync. Whether the app asks again by itself, from `core/sync/sync-model.ts` and
`backoff-policy.ts`:

| Status | Asks again by itself? | When | Panel sentence |
|---|---|---|---|
| Up to date (`synced`), and a sync that began from it | Yes | Every 5 minutes (`SYNC_EVERY_MS`) | "The list checks again every 5 minutes." |
| Offline (no answer) | Yes | After 30 s, doubling to 30 minutes at most (`backoffMs`) | None: not every 5 minutes. The status line says "Trying again later." |
| Sync is waiting, a 5xx or an answer not understood | Yes | The same doubling backoff | None, as above |
| Sync is waiting, a 429 | Yes | After its Retry-After, held between 1 second and 1 hour (`retryWaitMs`); the doubling backoff when it gave none | None, as above |
| Pairing ran out (`expired`) | **No** | The timer fires every 5 minutes, but `due()` finds the token expired and shows "expired" again without asking the server, until the person pairs again | None: the plate asks for "Pair again" |

"List incomplete" panel: its text ("A class appears here once it loads correctly") makes no promise
about when, so it is unchanged in every status.

### A class that needs a newer player

The state is a fact about one class, so it follows the selection and changes nothing else.

- **Words.** The meta line and the footer detail use one sentence, verbatim: "This class needs
  a newer version of the player". No full stop (a status line, see "Wording"), no version number,
  no link, no name of the music source. The sentence is text in the page (L9).
- **Selectable.** The row keeps its look and takes the bar and outline of the selection like any
  other. Up, Down, Home, End, Page Up, Page Down, a click and the filter work as before; the
  instructor can see which class it is and why it cannot start.
- **Start, disabled.** The button keeps its place, size (at least 44 px high) and label "Start
  class". It takes the disabled look: the
  `--stage-raised` fill in place of the white one, a 1 px `--stage-line` border, the label in
  `--light-3`. **The "Enter" hint is not shown** (it would
  promise a key that does nothing); the button is narrower by the hint and does not move the
  footer's detail. Enter on the list and a click on the button do nothing, and no message
  appears for them: the reason is already on screen.
- **Minimum contrast for disabled text.** The disabled label is at least 4.5 : 1 against the
  button fill (`--light-3` on `--stage-raised` measures 6.1 : 1). This is below L2's 7 : 1 for
  an active button, on purpose: a disabled control reads as unavailable, and the words next to
  it carry the meaning. It stays `--light-3`, as #927 built it, which is the one disabled label on
  this screen at 6.1 : 1 (other screens use `--light-2`). The footer
  detail is ordinary detail text at 7 : 1 or more.
- **Focus.** A disabled button takes no focus, so Tab skips it; the list stays the one Tab
  stop and its focus ring is unchanged. When selection moves to a startable class, Start is
  enabled at once and its hint returns.
- **Screen reader.** The button carries `aria-describedby` pointing at the footer detail, so a
  screen reader reading the button says "Start class, dimmed" followed by "This class needs a
  newer version of the player". The selected row's meta line is read with the row. The change
  of selection is not announced separately.
- **Not a plate.** Nothing in this state needs the instructor to act in the player now, so it
  uses no white plate and no marker; the sentence is the whole cue (L5). A class file opened
  from disk that needs a newer player is not this state: it is refused with
  `NEWER_VERSION_MESSAGE` on the file-error plate.

**On the phones.** The class's key keeps its place and title, and its second line, in place of
"45 min · 11 songs", reads the desktop's sentence, verbatim: **"This class needs a newer version of
the player"**, at the key's label tier, on up to three lines, with no tag and no marker. The key is
not dimmed: pressing it comes back to the list with the plate "That class cannot be opened", detail
"This class needs a newer version of the player.", as built (`room/plate-words.ts`). The phone has no
footer and no Start of its own.

| Case | Desktop | Phones | Built by |
|---|---|---|---|
| A class format major this app does not know | Row and Start as above | Row and plate as above (#1201) | Built |
| A music source this app does not know | Row and Start as above | Row and plate as above (#1209) | Built |

### Classes that still play

"The classes shown still play." and "Saved classes still play." are written **only when every listed
row can be started**. A row cannot be started when it says "This class needs a newer version of the
player" or, in the iOS app with Swedebeat off, "Not available in this app yet". The rest of each line
stays, and no word is added:

| Where | With such a row listed |
|---|---|
| Detail of "List incomplete", and the line under a status or plate (both) | "Not every class could be loaded." |
| "Pairing ran out", with classes (both) | "Pair again to get new and changed classes." |
| "Sync is waiting", with classes (desktop) | "The server is busy or not answering well. Trying again later." |

The filter does not count: a row it hides is still listed. This rule comes before the words of every
other table in this file. Both apps do this.

### The phone's class list (Android and iOS)

The phone apps' instructor page (one page, shared by Android and iOS) is this list laid out for the phone ([app-modes.md](app-modes.md),
"Instructor mode"; it has no spec of its own for the list). Both cues use the words above and the
same rules as the desktop; the layout is the page's one column at the sizes of [app.md](app.md).
`incomplete` is one boolean in the list reply, separate from the status word, which does not change;
the page derives the words from both.

The status row holds the status words and "Unpair this phone". **The detail line sits under that
row**, that is under the "Unpair this phone" key, which has its own full-width line in both
orientations ("A sync moves nothing"). The page has no panel, so the detail line stands in for it.

| Status | With classes | No classes |
|---|---|---|
| synced | Status row "List incomplete" (hollow square, in place of "Up to date"); detail line "Not every class could be loaded. The classes shown still play." | Status row "List incomplete"; detail line "Not every class could be loaded, and none is shown yet. A class appears here once it loads correctly." |
| syncing | "Syncing" as it is; the rows detail line | "Syncing" as it is; the no-classes detail line stays ("A sync moves nothing") |
| offline, waiting | Own status words; the rows detail line | Own status words; the no-classes detail line |
| expired | The plate in place of the status row; the rows detail line under the plate | The plate; the no-classes detail line under it. The plate's own detail follows "A pairing that ran out": with no class it no longer says "Saved classes still play" |
| unpaired, unavailable | No cue: the page shows the existing plate or none, and no class ("unavailable": "Classes that could not be read, on the phones") | Same |

No marker: the existing page. "The classes shown still play" is written only where a class key is
shown. No key or placeholder ever stands for the class that failed.

Older-copy tag: the class's key carries one more line under "45 min · 11 songs", "Could not be
updated: older copy shown", at the key's label tier in `--light-2`. The key still opens the class;
the status words are unchanged.

Mock-ups: [incomplete](mockups/app-instructor-start-incomplete.html),
[no classes](mockups/app-instructor-start-incomplete-empty.html),
[pairing ran out](mockups/app-instructor-start-expired-incomplete.html),
[older copy](mockups/app-instructor-start-older-copy.html). Offline, waiting and syncing look like
the synced one with their own status words, so they have no mock-up of their own.

The status words and detail line are said once when they change ("What a screen reader is told"). Both
cues clear as on the desktop (a verified copy, removal by the server, a completed full resync that no
longer lists the class, unpairing or an account change); an empty change page and a restart do not
clear them. The checks of [app.md](app.md) (A1 to A13) apply; the mock-ups pass them at the phone
sizes.

### Classes that could not be read, on the phones

What the phone's list shows when something of it could not be read, stored or known, on Android and
iOS alike. The page is shared; each app's native code gives it the status word.

**The page reads the list** when it loads, after a native question ("Pair again", "Unpair this
phone"), after each sync (the sync's answer is the list) and **when the app comes back to the
front**, from another app or from a locked screen.

**A sync starts** when the page loads, after a new pairing, and **when the app comes back to the
front**, with these limits on the last one:

- **At most once a minute:** not within 60 seconds of the last sync the page asked for, whatever
  started that one. The read still happens. The time is the wall clock's, so that time spent locked
  counts.
- **Never while one runs.**
- **Never while a class is playing.** A class plays on the room page, and only the class list page
  starts this sync.

Nothing reads or syncs on a timer, so no words here promise a retry, and there is no "Try again"
control.

**The status word and the sync**, one rule:

- **While a sync runs, the word is "Syncing"**, from the moment the page asks for one until it
  answers, whatever the last one ended with.
- **When none runs, the word is the last sync's:** "Up to date" after one that brought the list up to
  date, "Offline" after one that ended offline, and "Sync is waiting" otherwise (refused, not
  stored, the account not named, or nothing settled). With the account unknown no sync has brought
  the list up to date, so it is "Offline" or "Sync is waiting".
- A failed read, a pairing that ran out and "Not paired" come before both.

**"Could not be read"** is what this read found: the file of the cursor and markers, or the class
folder, is there and cannot be read or listed, or there are class files and none of them can be read.
A class file that cannot be read is one that was not read: with others readable, those are listed. A
damaged file **was** read ("A damaged saved class"): beside damaged files only, unreadable ones give no
plate but the incomplete cue, also when nothing is listed.

| State | Status row or plate |
|---|---|
| The saved classes could not be read | Plate: heading **"The saved classes could not be read"**, detail **"Close the app and open it again."** The status line is empty and takes no place, "Unpair this phone" stays on its row, and there is no class key and no key on the plate |
| Some class files cannot be read, not all | The readable classes are listed, with the incomplete cue ("The phone's class list") and no plate |
| Some or all class files are damaged | The other classes are listed, with the incomplete cue and no plate; with none left, the no-classes detail line |
| A sync could not store, and the saved classes can be read | Status row "Sync is waiting", no plate, with the class keys that were read |
| The account is not known yet | No class key; the status word by the rule above |

- **"Unavailable" means this read failed.** It is never kept from a sync: the next read that works
  shows the list and the status it has then. On iOS this is what a locked phone gives, and the list
  comes back by itself after the unlock.
- **A class file that cannot be read is not a skip marker.** Nothing is stored or deleted for it, and
  its cue goes with the next read that reads it. A completed full resync that does not list its class
  removes the file, whether it can be read or not.
- **Nothing says that the classes are safe.** The phone cannot know it: a failed read also covers a
  cache of another account that could not be wiped.
- **A pairing that ran out** keeps its plate in the last three states ("A pairing that ran out"). A
  failed read comes first, as on the desktop ("States").

**One answer for each combination** (paired, pairing not run out):

| State | Classes, complete | Classes, incomplete | No classes, complete | No classes, incomplete |
|---|---|---|---|---|
| Could not be read | The plate alone, whatever is stored: no key and no cue | Same | Same | Same |
| Some class files cannot be read, not all | Cannot happen: such a list is incomplete | The readable keys and the rows detail line; the status word as always ("List incomplete" in place of "Up to date") | Cannot happen: such a list is incomplete | Only when every file that was read is damaged: no key, the no-classes detail line; status word as left |
| Some or all class files are damaged | Cannot happen: such a list is incomplete | As the row above | Cannot happen, as left | No key, the no-classes detail line, also while syncing; status word as left |
| Could not store, read works, no sync running | "Sync is waiting", keys | "Sync is waiting", the rows detail line, keys | "Sync is waiting", no key | "Sync is waiting", the no-classes detail line |
| Account unknown, no sync running, the last ended offline | Cannot happen: no class is read before the account is known | Cannot happen, as left | "Offline", no key | Cannot happen: no marker is read either |
| Account unknown, no sync running, otherwise | Cannot happen, as above | Cannot happen | "Sync is waiting", no key | Cannot happen |
| Account unknown, sync running | Cannot happen, as above | Cannot happen | "Syncing", no key, no cue | Cannot happen |

The two detail lines are those of "The phone's class list"; its rows for "offline, waiting" and
"syncing" give the same answers.

**The desktop compared.**

| State | Desktop | Why it differs |
|---|---|---|
| Read fails | Keeps "They are still on this computer. Trying again soon. You can still open a class file.", its panel and its "lasting" words ("States") | It does read again by itself, on a backoff, and a failed read deletes and wipes nothing; it can open a class file |
| Some class files are damaged | The same: not listed, the incomplete cue, asked for at the next sync | No difference |
| Some class files cannot be read | At the load, the plate of the row above. After it, the others are listed with the incomplete cue, and none readable is the plate ("A class file that cannot be read on the desktop") | At the load it decides nothing about a cache it could not read whole (`load` in `main/sync/cache.ts`); it reads again by itself, the phone at each showing |
| Could not store | "Sync is waiting" and no plate, as the phones, with the detail of "A class that could not be saved" and a retry on a backoff | It has a status line with a detail, and it does try again by itself |
| Account unknown, between two asks | "Syncing" and "Getting your classes" (`viewFor` in `core/sync/view.ts`) | It asks again by itself, after 30 seconds and then at most every 5 minutes (`sync-model.ts`, `due`); the phone asks only when the page starts a sync (on load, after a new pairing, on coming to the front) |

No new mock-up: the plate has the look of the phone's other plates, without a key, and the status
rows that of every status word ("The phone's class list"). The build's CI screenshots cover the
states.

### A class from Swedebeat in the iOS app

In the iOS build with Swedebeat off (`swedebeatEnabled`, issue #932) a class whose `music.source` is
`swedebeat` is listed and Start refuses it. On the phone, as built in #961, the row is not
selectable and the message on the row is the whole cue: no dialog, footer or further detail. On the
desktop sizes this is the "needs a newer player" state above with different words: the same
selectable row, the same dimmed Start (no Enter hint, no focus, `aria-describedby` on the footer
detail, Enter and a tap do nothing, no message appears), and the sentence, verbatim, **Not available
in this app yet** in the footer detail and at the end of the row's second line with a hollow grey
square. No other reason is given. Its states, mock-ups and numbers are in
[swedebeat.md](swedebeat.md) ("The iOS app", W11 to W13); Spotify and local-file classes are unaffected.

## What a screen reader is told

The desktop app's page and the two phone start pages each have one live region (`role="status"`,
whole words at once), in the document from the start and never seen. No other element is live: no
plate is `role="alert"`, and the status line, the files line and the update notice have no role of
their own. The words are the visible ones, and the rules are the website's (site.md, "What a screen
reader is told"): each thing is said once; a redraw says nothing; it is said again only when it
happens again; nothing is said for what the page shows as it opens.

| Page | Said, when it comes | Happens again when |
|---|---|---|
| Class list | The status line; the files line; the update notice as "Newer version available, <version>"; a plate (a class file that did not open, the music files, Swedebeat) as heading, then detail; a plate in the status line's place by its heading only | A class file fails to open again; the Swedebeat form stays open again for its reason; another press of "Pair this computer" or "Pair again" fails the same way |
| Settings | The update status line and its detail. The class list is out of sight: nothing of it is said, then or on the way back. A version Settings has said is not said again there; one it has not yet said when it closes is said on the list once, as the list's notice. A class file that does not open closes Settings, and the list says its plate | The check ends with another answer, or the same after "Checking" |
| Phone, instructor | The status line, the line under it, a plate as heading, then detail | The words change |

One exception to the opening rule: a plate that answers the press that brought the page (the phone's plate for a class that did not open) is said once, heading then detail, although the page opens on it. A reload drops the plate and says nothing.

## Keyboard

Everything is reachable and usable with the keyboard alone, in this order of Tab:
Settings, Open a class file, the status button (Pair this computer, Pair again, Cancel, Close) where there
is one, the update notice's "Open release page" when shown ([updates.md](updates.md)), the filter, the list, Start. The list is one Tab stop.

| Key | Where | Does |
|---|---|---|
| Up, Down | list | Moves the selection one row; the row scrolls into view, instantly |
| Home, End | list | First, last row |
| Page Up, Page Down | list | One screenful |
| Enter | list or Start | Starts the selected class |
| `/`, or Ctrl+F (Cmd+F) | anywhere but the filter | Focuses the filter (from eight classes) |
| Esc | filter | Clears the text; with the filter already empty, returns to the list |
| Esc | pairing, file-error plate | Cancel, Close |
| Ctrl+, (Cmd+,) | class list, with no class open | Opens Settings (also in the application menu) |
| Ctrl+O (Cmd+O) | anywhere | Open a class file… (also in the application menu) |
| Typing a letter | list | Moves the focus to the filter with that letter typed (from eight classes); with fewer classes, jumps to the next title starting with it |

The focus ring is 3 px `--light-1` (outline offset 2 px on buttons, inside the row on the
list), at least 3 : 1 against its neighbours everywhere (measured above 17 : 1). A click selects a
row; **only** Enter, or the Start button, starts. A double-click does not start a class.
Initial focus: the list, with the first row selected (or the previously started class, when it
is still there); with no classes, the primary button of the panel.

## Measurable criteria

Checked by the mock-up checks in [mockups/measure.js](mockups/measure.js) on every state at
every window size below (69 renderings: 23 states at three sizes); the product's CI screenshots are
held to the same
numbers.

| # | Check | Number |
|---|---|---|
| L1 | Cap height of text (a capital H in its face), as pixels and as a share of the window height at 1000×720 | Row title and the selected class's title in the footer (22 px type): at least 15 px (2.1 %). Status line and plate headline (20 px): at least 14 px (1.9 %). Buttons (17 px; Start 22 px): at least 12 px (1.7 %); Start at least 15 px. The code in the pairing state: at least 40 px (5.6 %). Length (Big Shoulders 26 px): at least 18 px (2.5 %). Second lines, details, dates (16 px): at least 11 px (1.5 %). Labels, column heads, shortcuts, tags (14 px): at least 9.5 px (1.3 %). **No text is set below 14 px** |
| L2 | Contrast of text against the pixels behind it, worst pixel | Titles, lengths, status line, buttons, details, dates: at least 7 : 1. Labels (14 px grey, `--light-3`): at least 4.5 : 1, and the label of a disabled button (checked as a label, with the cap height of its own type): at least 4.5 : 1. The measured worst pixel on the mock-ups is 19.1 : 1 for primary text |
| L3 | What is visible at once | Header with count, Settings and Open, status, list header, at least **5 full rows** and the footer with Start, at every size with titles that fit one line (the table above: 5 to 11 rows; 5 rows is the minimum when a plate is shown (expired, file error) at 1000×720, and **4 when the file-error plate and the incomplete line are both shown**; the worst case of wide capitals at 1000×720 shows 4; with the update notice shown, [updates.md](updates.md) U4 holds: at least 5 with the filter, 6 without); the selected row always fully visible |
| L4 | Colour | **No hue anywhere** on this screen (the checker's "hue outside a zone" test, which every element must pass): it shows no zone, so it uses no zone colour (rule 7). States are carried by words and by the marker shapes |
| L5 | Words with every marker | Every marker, plate and tag has its words beside it; the selected row also carries the bar and the outline |
| L6 | Nothing is cut | No title, status, detail or button text is cut or ellipsised, except the footer's title (two lines, then an ellipsis, with the full title in the selected row) |
| L7 | Controls | Every button and the filter at least 44 px high |
| L8 | Motion | Nothing animates. The checker's flash-rate and reduced-motion tests pass with no exemption |
| L9 | Text | All text is live text in the page; nothing is baked into a picture |

## Motion

There is no motion on this screen, so it has no reduced-motion variant to maintain: markers do
not spin or pulse (a hollow circle means "working" and stays still), a selection moves at once,
the list scrolls to a row instantly with or without the operating system's reduced-motion
setting (no smooth scrolling), plates and panels appear without a transition, and the pairing
countdown changes its text once a second. The score's moving strip belongs to the room screen.

## Wording

Sentence case, no full stop on a status line or a button, plain words, "One line, one fact":
presenter.md. Plates that carry a whole sentence from the player's own notices
(`NOTICE_TEXT` in `core/pairing/view.ts`, the file messages in `core/class-file.ts`) keep their
full stops, verbatim, so the words match what the shell already says. The existing pairing
panel's lines ("Not paired", "Asking the server for a code…", "Waiting for the code to be
confirmed on the website") are reused unchanged. The product's name is not set here; the
window's title bar carries it.

## Data each element needs

What `player/app/src/core/sync/` and its neighbours give. The renderer must only ever hold a view
built field by field, as `SyncView` and `PairingView` are: no token, no document body beyond the
fields below, no account key. The gaps this spec first listed were closed by #132 (merged).

| Element | Source |
|---|---|
| Status line (paired) | `SyncView.status` (`unpaired`, `syncing`, `synced`, `offline`, `waiting`, `expired`, `unavailable`), with `SyncView.unavailable` (`passing` or `lasting`) and `SyncView.incomplete`; the status word never changes for it, the screen derives "List incomplete" from both |
| Pairing, code, countdown, notices | `PairingView` (`state`, `userCode`, `page`, `secondsLeft`, `message`, `email`, `deviceName`, `pairAgain`), `NOTICE_TEXT`, `clockText` |
| The last sync's result, kept while the next one runs | `ListView.lastSync` (`core/list/last-result.ts`): the status and whether a write failed. The shell holds it, as the list page is loaded anew after each class |
| Header count | `SyncView.classes` |
| Pinned row, "Newer version", "Removed" | `SyncView.pinned.{id, after}` |
| Rows | `classListView` in `core/sync/class-list.ts`: `{id, hash, title, lengthMs, sport, source, songs, updated, playing, newer, notUpdated}`, only those fields, sorted A to Z |
| Row: updated | `published_at` kept with each cached class (an optional field in the cache file), in the row's `updated`, shown through `updatedText` in `core/sync/updated-text.ts` |
| "Needs a newer player" | The row's meta line and the footer's `aria-describedby` detail, from the same check that disables Start (#917, #931) |
| "Could not be updated" tag | The row's `notUpdated`, from `SyncView.notUpdated` (the skipped ids that still have a held copy) |
| "List incomplete" | One boolean in `SyncView` (`incomplete`): true while any skipped or damaged id has no row, or there is a held class that has no row: its file could not be read at the last read of the list after the load, or it reads back and the list cannot show it (that one is not counted or tagged, nothing is asked for or deleted, and it clears when a version that can be shown arrives or the class is removed). It carries no id, title or count; the renderer never learns which class |
| "Could not be saved" detail | One boolean in `SyncView`, true while the status is "waiting" because a write to disk failed |
| A damaged saved class | Its file, kept as the mark; `SyncView.incomplete` is true while it has no row |
| Cache being wiped | `SyncView.wiping` |
| Start | `pin` event (`id`, `hash`): the pin is of the version the instructor saw |
| Open a class file | `readPicked`, `readClassText`, and the four messages in `core/class-file.ts` |

### What each client keeps for the two cues

The two cues are one fact each, kept per class id and not per document: "this class's newer version
was rejected as `unusable`". Neither client keeps the rejected document, and the screen is built
from the id's skip marker plus whether a verified copy is held.

| | Older-copy tag on a row | List incomplete |
|---|---|---|
| Is | A skip marker for an id that has a verified copy | A skip marker for an id with no verified copy |
| Shown when | The marker's id has a row | Any marker has no row |
| Desktop before the cues were built | `SyncState.notUpdated` is set on `unusable` (`sync-model.ts`, `fetched`) and `SyncView.notUpdated` lists the held ids. It is memory only: the cache file holds `account` and `cursor` (`commit` in `main/sync/cache.ts`), so after a restart the cursor is past the skipped change, an empty page brings nothing back, and the tag is lost | `syncView` drops a marker with no held copy ("a class skipped that was never cached has no row to tag"), so the list shows "No classes yet" and "Up to date" |
| Android before the cues were built | Nothing: `FetchResult.Unusable -> next()` in `ClassSync.kt` keeps the old copy and records nothing; the list reply is `{classes, status}` with a strict shape (`classes.ts`) | Nothing: the outcome is `UP_TO_DATE`, the word is "synced", an empty cache reads as an empty list |
| Needs, desktop | The marker is written to the cache with the cursor, so a fresh service on the same cache has both; `SyncView.notUpdated` unchanged | The marker survives without a row; `SyncView.incomplete`, true while any marker has no held copy |
| Needs, Android | The marker kept in the cache beside the cursor; one optional boolean on each row of the list reply for the tag | The same stored markers; one optional boolean `incomplete` in the list reply, separate from the status word, which stays "synced"; the page derives "List incomplete" from both |
| Clears for an id | A verified copy of that id is kept (`set`); the server removes it (`drop`); a **completed** full resync did not list it (counted as removed); the cache is wiped, unpaired or the account changes | The same, nothing else |
| Does not clear | An empty change page; a page with only other ids; a restart; a later `unusable` for the same id (it stays); a full resync that is incomplete or failed (it clears nothing) | The same |

**Full resync.** When a full resync completes, every marker, with or without a held copy, whose id
was not listed is cleared, as the server's removal. A resync that fails or stops part-way clears no
marker.

**Write order.** A marker holds only the class id. Marker changes are committed in the same write as
the page's cursor. If the app stops after a verified copy is kept but before that write, the cursor
has not moved: the next sync gets the same page again, finds the class held at the same hash and
clears the marker in that page's commit. A stale marker can therefore last only until the next
successful sync, and no check on load is needed. This relies on one rule: a page entry whose class is
already held, verified, at the same hash clears that class's marker, exactly as keeping a new copy
does, and the clear goes into that page's cursor commit, as built on the desktop
(`core/sync/sync-model.ts`) and on Android (`ClassSync.kt`).

**Wire shape.** The Android list reply is read strictly and the parser is shared with iOS
(`parseClassList`), so the new keys (`incomplete` on the list, `notUpdated` on a row) are optional
and a missing key means false. Both apps also send a row's `source` as the class's own word; a word
the page does not know makes the row one that needs a newer player. A class of a newer format has
`needsNewer` and no `source`.

**A damaged saved class** needs no skip marker: the damaged file stays, is never served and is the
mark, until a new copy replaces it, the server removes the class, its new answer cannot be loaded (it
is then a skip marker, stored before the file goes) or the cache is wiped. "List incomplete" counts a
damaged file as a marker with no row. Where the file itself is gone, see the next paragraphs.

**As built on the desktop** (#1208, #1214):

- A class the server does not answer for, while it answers for others, is a skip marker too, also
  recorded as to be asked for again. An older copy keeps its row with the older-copy tag; with no copy
  the cue shows. The cursor moves past it (the phones keep the cursor before its page and ask at every
  sync; a full resync that starts forgets that cursor). The status is "Sync is waiting" until it is answered.
- A class published again while it was not answered, and then answered by its id before the next page
  of changes, keeps the earlier "Updated" date until that page lists it. The page's time is then written
  to the class file, with no request.
- Where no damaged file is left (gone, or another version) and the loss is found while the app runs, the
  desktop writes a small one in its place as the mark. The cursor does not move until that write works.
- `sync.json` has an optional list `held`: class ids with their hashes, `null` for a damaged one, in the
  cursor's own write. For a loss found at the start the list is the mark, and nothing is written then.
  Before a listed class file changes or goes, the list lets go of it; for a damaged class it names the
  new version first.
- The list never takes the file over 1 MiB, about 9,000 classes. Beyond that, a file deleted or swapped
  while the app is closed is not noticed, and a damaged class with no file left may lose its cue.
- An earlier app version reads the newer `sync.json` and drops the record of what to ask for again at
  its next write. Such a class keeps its cue or tag, and is not asked for by its id until it is
  published again or a full resync runs.
- An earlier app version also drops `held` at its next write. Until the list is filled again, a loss is
  not noticed, and a class found gone but not yet fetched loses its cue until it is published again or
  a full resync runs. If that version stops between a class file and its cursor, this one fetches the
  class once more.

Neither cue changes the cursor's progress, the integrity checks or the payload limits.

## What the screen never shows (plan section 3)

| Rule | How this screen keeps it |
|---|---|
| 1. Displays a finished class and nothing more | No editing, reordering or song choice; a class is listed and started as it is |
| 2. Software only, never controls equipment | Nothing on the screen refers to a bike or a machine |
| 3. Spotify's music stays in Spotify's app | The list names the music source only ("Spotify, 11 songs"); nothing plays or loads here |
| 4, 5. No road, ribbon, terrain or moving viewpoint | There is no scene and no sensor value |
| 6. Its own look | A plain list on black; no rings, no rider circles, no bars against a target line, no other player's palette or names |
| 7. Colour is the planned zone | No hue at all (L4) |
| 8. No hand-position icons, no "adjust by heart rate" | None |
| 9. Own names for load figures | The list shows no load figure |
| 10, 11. Text cues written at design time; nothing from past sessions | The list shows no cue and no history: no "last taught", no "most used", no suggestions; the order is the title's |
| 12. No camera | None |
| 13. Rider data one way; no ranked list | The list is the instructor's own classes in alphabetical order. No rider appears on it; no count of riders, no "popular" |
| 14, 15. Join code, no team games | None |
