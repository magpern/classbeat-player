# Screen spec: joining a class in the app

Status: proposed in the pull request for issue #628, for [ADR 0011](../adr/0011-the-phone-app-is-built-with-capacitor.md)
section 1 (rider mode) and [ADR 0007](../adr/0007-riders-in-a-live-session.md). Overview, sizes and
checks: [app.md](app.md). After the join the app shows the rider page of [rider.md](rider.md),
with the app's "Leave" added ("Leaving" below). Mock-ups: `mockups/app-rider-start.html` (step 1), `app-join-details.html`,
`app-join-code-error.html`, `app-join-error.html`, `app-leave-ask.html`, `app-join-joining.html`,
`app-join-joining-no-connection.html`, `app-join-waiting.html`, `app-my-numbers-leave.html`,
`app-class-complete-leave.html`, and their shots.

## Purpose

Let a rider join with the class code from the room screen and a nickname, with nothing else to
give. Nobody opens the app from the QR code's address, so the app adds one step before the rider
page's join form: the class code.

## Content, in priority order

**Step 1, the code** (rider mode's start page, app-modes.md):

1. Mode tag "Rider mode", title "Join a class", hint "Type the class code from the room screen."
2. The **Class code** field, `XXXX-XXXX`, with the focus and the keyboard up (capital letters; the
   hyphen is put in by the field).
3. "Continue" (main). It checks the code's shape only (8 letters); nothing is sent yet.
4. The mode strip (app-modes.md).

**Step 2, the rider** (the rider page's join form, rider.md "Getting in"):

1. Mode tag, title "Join the class", the code on a line ("Class code KXPD-RMTB"), and the privacy
   line: "Your instructor sees your nickname. FTP and max heart rate stay on this phone and are
   never sent."
2. Nickname (focus), FTP and max heart rate (optional), Remember on this phone.
3. "Back" and "Join the class" (main). Back returns to step 1 with the code kept. While joining,
   both give way to "Leave".

The join itself goes through native code (ADR 0011 section 1); the page sends only the code and
the nickname. After the join, rider.md's states hold, with no mode strip and with the app's "Leave" (below).

## Layout

| Size | Layout |
|---|---|
| Phone portrait | One column; the keys after the fields; a form may scroll down while the keyboard is up |
| Phone landscape | Two columns, the words at the left, the fields and keys at the right (rider.md) |
| Tablet | As the phone in the same orientation |

## States

| State | Mock-up | What shows |
|---|---|---|
| Step 1 | `app-rider-start` | As above |
| Code of the wrong shape | `app-join-code-error` | The field keeps what was typed, a thick white border, and "Codes are 8 letters." under it. Nothing was sent |
| Step 2 | `app-join-details` | As above |
| No nickname | `app-join-error` | The nickname field's error "Type a nickname, 1 to 24 characters." Nothing was sent |
| Unknown or ended class, class full | rider.md's notices | The server's answer after Join, in rider.md's words, on step 2 |
| Joined | rider.md | The rider page's class view |
| Joining | `app-join-joining` | rider.md's Joining, with the mode tag, and "Leave" where "Joining…" would be |
| Joining, no connection | `app-join-joining-no-connection` | No welcome 10 s after the join was answered: a plate with the head "No connection" and nothing else. The app keeps trying; the plate goes when the rider is in |
| Waiting, nothing to show | `app-join-waiting` | rider.md's "Waiting, nothing to show", with "Leave" under its words |
| My numbers | `app-my-numbers-leave` | rider.md's sheet, then a line and "Leave", full width, last |
| Class complete | `app-class-complete-leave` | rider.md's Class complete, with "Leave" where "My numbers" was |
| Leave the class? | `app-leave-ask` | "Leave" in My numbers, or Android's Back while joined: "Leave the class?", "To join again, type the class code again.", keys "Leave" and "Keep riding" (main, has the focus) |

## Leaving (issue #1199)

The same on Android and iOS. **The browser page has no "Leave"**: the rider closes the page
(rider.md).

| Where the rider is | The control | A press |
|---|---|---|
| Joining | "Leave" at the foot, in the place of the disabled "Joining…" key, shown from the start | Leaves at once |
| Waiting for the instructor, nothing to show | "Leave", the last thing on the page | Leaves at once |
| Class view (running, before the start, paused, holding, last interval, instructor away, reconnecting) | "Leave" in the My numbers sheet. **The class view does not change** | Asks "Leave the class?" |
| Class complete (no My numbers key) | "Leave" at the foot | Leaves at once: the class is over, so there is no ride to protect |

- **Leaving** stops every try to connect, closes the link, forgets the rider token, releases the
  screen wake lock, disconnects the sensors and opens step 1 with no plate. A late answer or a
  late connection changes nothing, also after the rider has joined again.
- **Numbers.** The FTP and maximum heart rate never leave the phone; the nickname and the class
  code are sent, in the join. **Any "Leave" that leaves deletes the numbers from the phone**, also before the
  server has answered the join, as every ending does (below).
- **No key covers a number or a cue** in the class view: nothing is added over it, and the one key
  added to Class complete takes the place My numbers had.
- **One rule for every "Leave" that leaves at once** (joining, waiting, Class complete, the one on
  "Leave the class?", and the one in My numbers once the class is complete): it ignores a press in
  the first 500 ms after it appears, appears again or takes another key's place (in My numbers,
  after the class completes). After that one press works, by touch, keyboard or screen reader. A
  touch or Space counts from when it went down.
- **A held key presses once.** In the phone apps' rider mode the repeats of a held Enter or Space
  press no key, "Leave" or any other. A held Enter in a field presses nothing again either, so it
  sends at most one join.
- **The two "No connection"** never show together. Until the server answers the join there is one
  try of 10 s, and if it fails the page is rider.md's "No connection" with "Try again". The plate
  belongs to the time after the answer and before the welcome: it appears 10 s after the answer,
  the app keeps trying, and it goes when the rider is in.
- **Android's Back** closes an open sheet, and on a joined page asks "Leave the class?". **On that
  question, Back is "Keep riding"**, wherever it was asked from. Before the server has answered
  the join, Back does what it did.
- **The class completes** while My numbers is open: it stays, and its "Leave" now leaves at
  once. While the question is open: it stays until answered.
- An ending that arrives while the sheet or the question is open wins: step 1 with its plate.

### Keyboard, screen reader and focus

The "Leave" keys this adds (joining, waiting, My numbers, Class complete) are buttons named
"Leave", at least 64 px high and last on their page in the keyboard and screen reader order. They
are white, grey and black, and never the main key. "Leave the class?" keeps its own order: "Leave",
then "Keep riding".

Two rules hold on every page. **Drawing the same page again never moves the focus** (a plate coming
or going, "Reconnecting", a switch, a new interval). **If the focused control goes away**, the focus
goes to the page's heading unless the table says otherwise. The keyboard comes up only where the
table puts the focus in a field and says so. A heading or the class view that takes the focus shows
no focus ring: neither is a control.

| State | Focus when it appears | Order | What is announced |
|---|---|---|---|
| Step 1, however it is reached (opening, "Back", "Leave", an ending) | Class code field, keyboard up | Mode tag, heading, plate, hint, field, Continue, mode strip | "Class code", the field; after an ending, its plate once. After "Leave", nothing else |
| Code of the wrong shape | Class code field | As step 1, the error after the field | "Codes are 8 letters.", once |
| Step 2, also after "Try again" | Nickname field, keyboard up | Mode tag, heading, code, privacy line, fields, switch, then "Back", "Join the class"; with Forget shown: "Join the class", "Back", "Forget" | "Nickname", the field |
| Step 2, a field in error | The first field in error | As step 2, each error after its field | That error, once |
| Step 2, a plate from the server ("Too many tries...", "Something went wrong...") | Nickname field | As step 2, the plate before the privacy line | The plate, once |
| "Could not join", "No connection" page | Its heading | Mode tag, heading, its line, code, "Try again" | The heading and its line |
| Joining | The heading; **not** "Leave" | Mode tag, heading, class code, status, plate, locked fields and switch, "Leave" | "Joining the class", then "Getting you into the class" as a status |
| Joining, the plate appears | Does not move | As above | "No connection", once; not again on each try |
| Waiting, nothing to show | The heading | Heading, its line, "Reconnecting" when shown, "Joined as ...", "Set your screen to stay on" when shown, "Leave" | The heading; "Reconnecting" once when it comes, nothing when it goes. The focus does not move |
| Class view, from joining or waiting | The view itself, which is never drawn again: it has no heading, and the next thing read is its first element, the top line | As rider.md and sensors.md: top line, zone, countdown, position, effort, next, "My numbers", the sensor key | The top line |
| Class view, "Waiting for the instructor" or "Reconnecting" comes or goes | Does not move | As above | The plate as a status when it comes, nothing when it goes |
| Class view, after "Done" or Back on the sheet | "My numbers" | As above | "My numbers, button" |
| My numbers opens | Its heading; no field, so no keyboard | Heading, note, the two fields, switch, Forget when shown, Done, "Leave" | "My numbers", heading |
| My numbers, "Done" with a field in error | The first field in error | As above, each error after its field | That error, once |
| My numbers or step 2, "Forget" (the key goes) | The heading | As above | The heading |
| Class complete, also when "My numbers" had the focus | The heading "Class complete"; **never** "Leave" | Top line, "Class complete", class length, "Thank you for riding.", "Leave" | "Class complete", heading |
| "Leave the class?" opens | "Keep riding" | Heading, its line, "Leave", "Keep riding" | An alert dialog (`alertdialog`) named by its heading and described by its line: "Leave the class?", its line, "Keep riding, button" |
| "Keep riding", asked from My numbers | "Leave", in the sheet as it was, the typed numbers in their fields | As the sheet | "Leave, button" |
| "Keep riding", asked by Android's Back | "My numbers" in the class view; the heading on joining, waiting and Class complete | As that page | That control or heading |
| The sensor sheet opens ("The sensor sheet in the apps" below) | Its heading | Heading, its lines, "Done" | The heading |
| The sensor sheet closes ("Done", Android's Back, or the class completing) | The view itself; when the class has completed, the heading "Class complete" | As that page | The top line, or the heading |
| Removed, ended or lapsed | Step 1's row | Step 1's row | Step 1's row |

### What a screen reader is told

The two phone start pages have one live region (`role="status"`, whole words at once), in the
document from the start and never seen; no plate or error line is `role="alert"`. What is told and
when is the rider page's rule (rider.md, "What a screen reader is told"), with the app's own words:
a plate as heading, then detail; the errors of a form in one saying, and again after "Continue",
"Join" or "Done" finds them again; "Joined as ..."; "Reconnecting" or "No connection" when it comes;
the ending's plate; a lost sensor and its return. Nothing is said for the page as it opens, no
number is ever said, and after the class has ended nothing about sensors or fields is said.

The mode switch, its native screens and "Still in rider mode" are [app-modes.md](app-modes.md)'s.

## The sensor sheet in the apps (issue #1232)

The apps cannot connect to a sensor yet, so the sensor key of the class view opens one sheet:

| Part | Words |
|---|---|
| Heading | "This app cannot connect to a sensor yet." (written without the full stop, as every heading) |
| Line | "Readings stay on this phone. Nothing is sent, saved or compared." |
| Key | "Done" (main) |

It has no other line: the browser page's second line speaks of a browser or a web page. The
browser page keeps its words ([sensors.md](sensors.md)). The same on Android and iOS.

Built (#1249, #1252).

## What "Remember on this phone" keeps

The nickname is **never remembered**: the rider types it again each class, and step 2 always
opens with the nickname empty and in focus (ADR 0007 section 1, rider.md). With "Remember on this
phone" on, only the FTP and the maximum heart rate are kept, on the phone only, so those two
fields come up filled. They never leave the device: the join still sends only the code and the
nickname.

While something is remembered, step 2 shows **Forget** beside Join, as on the web page
(rider.md): it deletes both values from the phone, turns the switch Off and clears the two
fields. It touches only those two values; the nickname is never involved. It has no mock-up of
its own.

They are **cleared** (the fields come up empty and the switch is Off) when:

- the rider leaves the class (any "Leave" of "Leaving" above that leaves);
- the app changes mode, in either direction (switching ends the rider's session, app-modes.md),
  also in the switch a start makes (app-modes.md, "Where the app starts");
- the class ends (rider.md's **Ended** screen, "The class has ended");
- the rider is dropped from the session (rider.md's **Removed** screen, "The instructor removed
  you from this class", or the token dropped).

Each of the four endings, Removed and Ended included, returns to step 1, so the next rider on a shared phone sees nothing of
the last one. No mock-up pre-fills the nickname; the join mock-ups show the nickname empty and
Remember Off. Settled in issue #633; ADR 0007 and rider.md win.

## Motion and reduced motion

app.md; rider.md for the class view.

## Wording

rider.md's words throughout. "Class code" for the code, "nickname" for the name.

## Rules (plan section 3)

| Rule | How these screens keep it |
|---|---|
| 7. Colour means the planned zone | No hue before the join; after it, rider.md's |
| 12. No camera | The code is typed; nothing asks for the camera |
| 13. Rider data one way | The join sends the code and the nickname only; FTP and heart rate stay on the phone; the page never shows another rider |
| 14. Join code is a session id only | The code is used to join and nothing else; the rider token lives in native memory for the session and is dropped on leave |
| 15. No team games | None |

## Open questions

- Opening the app from the QR code (app.md): default no, so step 1 stays.
