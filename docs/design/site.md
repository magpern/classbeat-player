# Screen spec: the website pages

Status: proposed in the pull request for issue #131; amended for issue #511 (instructors sign in with
classbeat, ADR 0010; the account states built in #508 and #513). Two account states differ from #508 as
built and are marked "Specified for #511, not yet built" (Opening classbeat, the reason line). Design system: [system.md](system.md).
Neighbouring specs: [class-list.md](class-list.md) (the same class list, in the computer's own
window) and [presenter.md](presenter.md) (wording convention). Reference mock-ups and screenshots:
[mockups/](mockups/), files `site-*.html` (76 mock-ups) and `site-*-<width>.png`. **Where a mock-up and this text
differ, the text wins**; the mock-ups are layout references, and the rows below say where one
shows something older. The product's CI shoots 23 states of the first website issue (sign-in,
the shell and the errors). Seven have no mock-up of their own and are held to the row that
names them: `sign-in-no-passkey` (the start state without the "or" and the passkey button),
`sign-in-passkey-limited`, `sign-in-passkey-wait` and `sign-in-passkey-busy` (the three
passkey 429 plates below), `sign-in-server` and `sign-in-offline` (the server and offline
plates over the sign-in form) and `shell-signed-in` (the header with a signed-in page).

## Purpose

The pages the instructor uses in a browser (plan section 5, "A small website"): sign in, see the
classes, pair and revoke devices, manage the account. It is read at arm's length on a phone, a
tablet or a laptop, so it follows the class list's convention: sizes in pixels, not shares of the
screen height (the room-distance numbers of room-2d.md do not apply), and the same tokens.

It is a small site and nothing more (rule 1): the classes are shown as they were sent, never
edited, never reordered, no song choice, no rider data, no ranking (rule 13), no legal text (that
is the owner's). The product's name is not set here; the mock-ups carry the placeholder "Class
player" in the header, one string to replace.

## Pages and their addresses

| Page | Address | Who sees it |
|---|---|---|
| Sign in | `/sign-in` (the mailed link is `/sign-in#<token>`) | Anyone |
| Classes, a class | `/classes`, `/classes/{id}` (`/` goes to `/classes`) | Signed in |
| Devices | `/devices` | Signed in |
| Pair a device | `/pair` (ADR 0002, section 6; the app opens it) | Signed in |
| Account: Sessions, Passkeys, Linked apps, Your data | `/account/sessions`, `/account/passkeys`, `/account/links`, `/account/data` (`/account` goes to Sessions) | Signed in |
| Connect an app | `/link/source?...` (ADR 0002, section 7; the source opens it) | Signed in |
| Errors | shown in place of a page, or on any page | Anyone |

A signed-in page reached while signed out (a 401 `not_signed_in` from any route) goes to Sign in.
**It says "Your session ended" only to someone whose session ended while they used the site**
(#1314): a signed-in route answered earlier in the same page's life (since its last full load),
and now answers 401. A first visitor sees the sign-in page with its ordinary words (row
"First visit"), and so does anyone the page cannot tell about, for example after a reload. That is
kept in memory only: nothing about the person is stored, and no address carries it. Signing out and
deleting the account are not a session that ended. A reload is a new page life: `/sign-in` then
shows no note. **A sign-in with classbeat does not return to the page that
asked**: it lands on `/classes` (ADR 0010, section 6), and the page that asked, `/pair?code=…` and
`/link/source?...` included, is opened again by hand, with the pairing code typed again. The sign-in
page says so under "Sign in with classbeat", so nothing promises a return the backend does not
make: after a session that ended, "Open the page you were on again." (row "Session ended"); and,
with no such note, what is left to do when the person was sent there from `/pair` or
`/link/source` (rows "First visit, from /pair" and "First visit, from /link/source"). Only the
path is read, from memory; nothing of the address (no code) stands in the page or is stored. **Only for a sign-in by email link** (follower accounts; ADR 0006) the
page returns to the page that asked: only a path of this site from the table above is ever
returned to (no address typed by anyone else is followed, no open redirect), and the `/pair` and
`/link/source` query is kept with it. No page
address is ever put in the sign-in address, and it never holds a token. The one thing the sign-in address may carry is a **return entry** in the fragment (never a query), taken from a fixed table in the site's code (today one entry, `control`, which means `/control`). The fragment is `#return=control`, or `#return=control.<class code>` when the rider has typed a class code in full or arrived with `#<join code>`; the class code only names the session and gives no control, and the control code is never sent. The page reads the entry, keeps it in memory only and removes it from the address bar at once, before any request. Anything that is not in the table, or a code that is not in the class-code alphabet, is ignored and the sign-in goes to the default page (`/classes`). After sign-in the page returns by a full page load (`/control` is a separate bundle), to `/control` or `/control#<class code>`. Nothing is written to storage. A sign-in by email link opened in a new tab returns to the companion too (ADR 0006); the page looks the same. **A sign-in with classbeat carries no return entry** (ADR 0010, section 6): it lands on `/classes`, the entry is kept in memory only and is never sent, and the sign-in page says so before the person leaves (row "Start, from the companion" below).

### A page that the browser brings back

**What a page shows about a person is shown only while that person is signed in, also when they
come to it with Back or Forward** (#1318). The rule is one for every page of the site, `/play` and
the companion page, and it is kept twice:

- **The backend serves these pages `Cache-Control: no-store`**, which asks the browser not to keep
  them: Back is a new load, and the page asks who is signed in. With no connection, Back shows the
  browser's own offline page. The files a page loads are stored as before.
- **A page that a browser keeps all the same** and shows again without loading it is hidden as it
  is left, and is shown again only once it is drawn as if it had just been loaded: it knows nothing
  of who is signed in, asks with its first request, and shows what the answer says. An answer that
  was under way when the page was left never reaches it. If it cannot be drawn, it is loaded; it is
  never left hidden.

Then:

- Not signed in: the sign-in page with its ordinary words (row "First visit").
- Still signed in: the page is drawn from the new answer. A page that was kept holds its height until
  the answer is in, so it stays at the place it was scrolled to; on a new load the place is the
  browser's to restore. An open panel, a typed field, a filter and a note are gone, as after a
  reload.
- `/play` reads its address again: a class that was open starts again from its start. The
  companion page keeps the class code in its field, asks again whether this browser is signed in,
  and connects again with the token of its tab, if it has one: nothing of the class shows, or is told
  to a screen reader, until the computer tells it.
- Nothing about the person is stored for this.

Signing out in one tab does not change another tab that is open at that moment: that one goes to
Sign in at its next request, or when it is opened, reloaded or brought back.

## What every page has

- **Header:** the product name, then Classes, Devices, Account and "Sign out" (a button that sends
  `POST /api/site/sign-out`). The current page carries `aria-current` and a 3 px bar under it, so
  it is never colour alone. The signed-out pages have the name only, and so does "That page is not
  here" unless the page already knows that someone is signed in (#1314; row "Not found" under
  "Errors"). Nothing hides in a menu: at
  phone width the links wrap onto their own row. **Height as built:** the links are 8 px apart
  in both directions, so at 390 px the header is three rows (the name, the three links, "Sign
  out") with 8 px between rows, and about 8 px taller than the first mock-ups drew it; the mock-ups
  now match. The account sub-page links use the same 8 px, and at 390 px wrap onto a second row
  ("Your data" alone).
- **One `h1`** per page, in `main`; a "Skip to content" link is the first control (visible on
  focus; not in the mock-ups, which show a resting page).
- **Account area:** the four sub-pages sit beside the content at desktop width and above it as a
  row of links at phone and tablet width.
- **Two kinds of message, both with words and a shape.** A **plate** (white, black text) is for
  what needs the person: a refusal, a limit, an error. A **note** (outlined) is for "done".
  Working is a hollow circle and a sentence. Shapes never carry meaning alone. A screen reader is
  told of each through the page's one live region ("What a screen reader is told").
- **Destructive actions confirm in the page**, not in a pop-up: the row or the page is replaced by
  a panel (`role="alertdialog"`) with the consequence in a sentence, the safe button first and
  focused, and the destructive one second. Esc cancels. **One focus rule for panels:** a panel
  that asks for a decision opens with focus on its safe button ("Keep it", "Keep the class",
  "Cancel", "Keep my account"), and that button is the filled primary; the destructive button
  is second and outlined. This holds when the panel also holds a field: the delete-account panel
  asks for the typed address (or, for an account with no email, the words “your classbeat account”), and still opens on "Keep my account", with "Delete everything"
  off until the field has text; the person tabs back to the field. A panel that is a form (add
  a passkey, rename) opens with focus in its first field, and its main button is the filled
  primary. Nothing is sent when a panel opens.
- **Messages head the page.** A plate, a note or "Confirm it is you" that answers an action sits
  at the top of the page's content: under the page's own heading on Sessions, Passkeys and
  Linked apps, and first on Your data, above both of its sections, because either section may
  have caused it (S3: it is in view at 390 × 844). The exception is a message that belongs to one
  control and stays beside it: the export limit plate sits above "Download export", and the
  export-started note sits beside it.
- **Forms:** a visible label above the field (never a placeholder alone), the hint below, the
  error below that with a hollow square and words, and a 4 px border on the field in error.

## Layout at each size

CSS pixels. Under 600 is the phone, 600 to 999 the tablet, 1000 and up the desktop. The page
column is at most 960 px (640 px for the narrow pages: sign-in, pair, connect). Side padding 16,
24, 32 px. The page never scrolls sideways, down to 320 px wide and with the browser's text at
200 % (check S9); sizes are set in `rem` in the product so the browser's own text size works.

| Element | Phone | Tablet | Desktop |
|---|---|---|---|
| Header | Name, then the links on a second row; "Sign out" ends it | One row | One row, 32 px padding |
| Class list | Title on its own line, then length, source and date on one line | Four columns: class, length, from, changed, with column labels | The same, in the 960 px column |
| Row with actions (device, session, passkey, app) | Text, then the buttons beneath | Text left, buttons right | The same |
| Buttons in a form | Full width | Natural width | Natural width |
| Account sub-pages | A row of links above | The same | A column of 200 px on the left |
| Class intervals | Start and length with the zone, the targets and the cue on lines under it | A row: start and length, zone, targets, cue | The same |

Every page is shown at 390, 820 and 1280 px in the mock-ups; the main state of each page is kept
as a picture at all three, the rest at 390 and 1280. The main states are also checked at 320.

## Pages, their states and the routes each element uses

Routes are under `/api/site/` and use the session cookie (ADR 0002, section 5); the request
errors are those of `backend/src/player_backend/site/`. The passkey routes are not merged yet
(issue #130): the names below are **working names** and the Developer of #130 owns the final ones;
the web issue corrects this table to them. Whatever the names, a page needs exactly these
functions: sign-in options and completion, registration options and completion, list, rename and
remove.

### Sign in

Sign in with classbeat, the email link and a passkey, and the pages around them. One narrow column.

**How the page serves both kinds of account.** Before sign-in the page cannot know which kind of
account the person has (ADR 0010, section 7: the email link and passkeys are closed for
instructors; followers keep them). So the page holds both, in a fixed order:

1. **"Sign in with classbeat" first.** It is the only filled button on the page, full width at
   phone width, and the line under it (16 px, `--light-2`) says "You sign in at classbeat, then
   come back to your classes."
2. **The follower group second.** A 1 px `--stage-line` rule, 32 px of space above it, the heading
   "Follower accounts" (a `h2`) and one sentence: "Instructors sign in with classbeat, above.
   Follower accounts sign in with an email link or a passkey." Under it the email form and the
   passkey button as before, with one change: "Email me a sign-in link" and "Sign in with a
   passkey" are both **outlined**, so the page has one primary action. The "or" label between them
   stays.
3. **No dead end for an instructor who types an address.** The answer to an address that cannot
   sign in never differs (row "Not on the allowlist"), so the page cannot say "not for
   instructors" there. The group heading says it up front, and the "Check your mail" page repeats
   it in one line.

The email form and the passkey button are not removed and not hidden behind a control: nothing
hides in a menu, and the follower group is a fixed block that can be dropped later without a
change to the classbeat block above it. Every other state of this page (a note above the form, a
plate, the busy states) shows the same two blocks. Whenever one request is under way (the
classbeat start, a link request, a passkey), **all three actions are disabled** and keep their
labels, so only one request is open.

| State | What the person sees | Route | Mock-up |
|---|---|---|---|
| Start | "Sign in"; "Sign in with classbeat" (filled, focus order first) with "You sign in at classbeat, then come back to your classes."; then the follower group: "Follower accounts", its sentence, an email field, "Email me a sign-in link" (outlined), the label "or", "Sign in with a passkey" (outlined) and the line "A passkey uses this device's fingerprint, face or screen lock." A browser without passkey support shows no passkey button and no explanation. Pressing "Sign in with classbeat" sends `POST sign-in/classbeat/start` with the body `{"purpose":"sign_in"}` and **no `return_to`** (ADR 0010, section 6), then goes to the address the answer holds | `POST sign-in/classbeat/start`; `POST sign-in/link`; `POST sign-in/passkey/options`, then `POST sign-in/passkey` | [sign-in](mockups/site-sign-in.html) |
| Start, from the companion | `/sign-in#return=control[.<code>]` (the steering page): the same page, with one more sentence under "Sign in with classbeat": "Then open the companion again." The entry is read, kept in memory and removed from the address bar at once, as before; the class code is never shown and never sent. The email link under it still returns to the companion (ADR 0006) | the same | [from the companion](mockups/site-sign-in-classbeat-return.html) |
| Opening classbeat | One working line under the heading, "Opening classbeat…" (a hollow circle and the words, the "…" a real ellipsis kept with "classbeat"). The three actions are disabled and keep their labels; the classbeat button does not change to "Opening classbeat…". Nothing else says it | pending, then the page leaves for classbeat | [opening](mockups/site-sign-in-classbeat-opening.html) |
| classbeat did not finish | `/sign-in#error=classbeat`. Plate "The sign-in with classbeat did not finish", "It may have run out of time (a sign-in works for 10 minutes), been used already, been started in a different browser, or your classbeat account may not be let in yet. Nothing was changed." One plate for every refusal of the callback, because the address carries no reason (ADR 0010, section 2). The plate heads the form; **the button under it is "Sign in with classbeat" again, never "Try again"**. Focus goes to the plate. The fragment is read, kept in memory and removed from the address bar at once; only the exact value `classbeat` is read, anything else after `#error=` is ignored and shows the plain Start | none (the callback's `303`) | [did not finish](mockups/site-sign-in-classbeat-error.html) |
| classbeat did not open | Plate "That did not work, and it was not your doing", "Try again in a moment. If you were changing something, check that it happened before you repeat it." The same plate for a 5xx and for an answer with no usable address (not HTTPS, a user name in it, and the other checks of `classbeat-start-model.ts`). Offline: the plate "You are offline", "Check your connection, then try again." ([offline](mockups/site-sign-in-classbeat-offline.html)). The button under the plate is "Sign in with classbeat" again | 5xx, or an answer the page does not accept; offline | [did not open](mockups/site-sign-in-classbeat-failed.html) |
| classbeat limit | Plate "Too many sign-in requests", "Please try again in about N minutes" from `Retry-After`, then "One network connection can start 20 sign-ins with classbeat in 10 minutes." The page stays | 429 from `POST sign-in/classbeat/start` | [limit](mockups/site-sign-in-classbeat-limited.html) |
| classbeat did not confirm (still signed in) | Every refusal of the callback answers `/sign-in#error=classbeat`, a **re-authentication** too (ADR 0010, sections 2 and 5): the classbeat user was another account, the sign-in was too old, or the cookie did not match. The person is **still signed in** and arrives from "Confirm with classbeat". On `#error=classbeat` the page first asks `GET me`: 401 shows the row "classbeat did not finish" above; 200 shows this state; while it is pending, one working line "Checking your sign-in…". This state is **not the sign-in page**: signed-in header, `h1` "Confirm it is you", and plate "classbeat did not confirm it is you", "You may have signed in at classbeat as a different user. You are still signed in here, and nothing was changed. Sign in at classbeat as the same user, then make the change again." No email form, no passkey, no follower group. Two buttons: "Confirm with classbeat" (it sends `{"purpose":"reauth"}`, **never `sign_in`**, because a `sign_in` would end this session and could sign in as another account) and "Back to your classes" (a link). A failed or offline `GET me` shows that failure's plate with no sign-in action | `GET me`; `POST sign-in/classbeat/start` with `{"purpose":"reauth"}` | [not confirmed](mockups/site-sign-in-classbeat-reauth-refused.html) |
| Not an email | Field error "That does not look like an email address", the typed text kept | 422 `invalid_email` | [invalid](mockups/site-sign-in-invalid-email.html) |
| Too many requests | Plate "Too many sign-in requests", "Please try again in about N minutes" from `Retry-After`, then "One network connection can ask for 10 sign-in links an hour, whatever the email address"; the form stays | 429 `too_many_requests` | [limited](mockups/site-sign-in-limited.html) |
| Check your mail | Note "A link is on its way if *address* can sign in", how long it works (once, 15 minutes, this browser), a hint about spam and spelling, the line "If you run classes, an email link does not work for you. Go back and sign in with classbeat.", "Send the link again", "Use a different address" | 200 `accepted` | [sent](mockups/site-sign-in-sent.html) |
| **Not on the allowlist** | **The same "Check your mail" page, word for word.** ADR 0002 section 4 fixes that the answer for an address that cannot sign in never differs from one that can, so no page may say "not allowed" (it would tell anyone whether an address has an account). The hint on the page ("Only addresses that have been let in can sign in") is there for every visitor and is how the person learns the reason | 200 `accepted` | [sent](mockups/site-sign-in-sent.html) |
| Link opened | "Finish signing in", a "Sign in" button, "This works only in the browser where you asked for the link". The token is read from the fragment and removed from the address bar; opening the page signs nobody in | `POST sign-in/complete` on the button | [link](mockups/site-sign-in-link.html) |
| Signing in | The button disabled, "Signing you in…" | pending | [working](mockups/site-sign-in-link-working.html) |
| Link expired, used or refused | Plate "This link cannot be used" with the three possible reasons, and the sign-in page (both blocks) to ask for a new link. One page for every refusal (expired, used, unknown, other browser) | 401 `sign_in_refused` | [refused](mockups/site-sign-in-link-refused.html) |
| Waiting for a passkey | "Waiting for your passkey. Follow the prompt from your browser or device", the passkey button, now reading "Waiting for your passkey…", "Email me a sign-in link" and "Sign in with classbeat" all disabled, so only one request is under way (disabled text keeps 7 : 1, S2). It lasts until the answer is in, through the one resend after a busy answer (below) | the browser's prompt | [waiting](mockups/site-sign-in-passkey-waiting.html) |
| Passkey failed | Plate "That passkey could not be used", "The request may have been cancelled, or the passkey may have been removed. Try again, or ask for an email link below." (the plate sits above the page, so "below" is the follower group), "Try again", and the email form | 401 from `POST sign-in/passkey` | [failed](mockups/site-sign-in-passkey-failed.html) |
| Passkey limit | Plate "Too many sign-in requests", "Please try again in about N minutes" from `Retry-After`, then "After 10 passkey sign-ins that fail within 10 minutes, this network connection has to wait"; the form stays | 429 from `POST sign-in/passkey` with a `Retry-After` over 1 second | [limited](mockups/site-sign-in-limited.html), layout only: it shows the link limit's words. The words are this row's; the CI shots `site-sign-in-passkey-limited-*` show them |
| Passkey wait | Plate "Too many sign-in requests", then only "Please try again in about N minutes" from `Retry-After`, or "Please try again in a moment" when it is 1 second. Nothing about failed sign-ins: the person may have made none. The form stays | 429 from `POST sign-in/passkey/options` (sign-ins started); 429 from `POST sign-in/passkey` with no `Retry-After`; 429 from `POST sign-in/passkey` with `Retry-After: 1` (another attempt still being checked) on the one resend too | [limited](mockups/site-sign-in-limited.html), layout only: it shows the link limit's words. The words are this row's; the CI shots `site-sign-in-passkey-wait-*` and `site-sign-in-passkey-busy-*` show them |
| First visit | Nobody has signed in since the page was loaded and a signed-in page was asked for (`/` included): the "Start" page, with no note and the ordinary line under "Sign in with classbeat" | 401 `not_signed_in` | [sign-in](mockups/site-sign-in.html); the CI shots `site-sign-in-first-visit-*` show it |
| First visit, from /pair | The "First visit" page, and the line under "Sign in with classbeat" reads "You sign in at classbeat, then come back to your classes. To finish pairing, open the pairing page again and type the code your device shows." (with or without a query in the address; a follower's passkey or email link does come back to the page) | 401 `not_signed_in` on `/pair` | [sign-in](mockups/site-sign-in.html), layout only; the CI shots `site-sign-in-from-pair-*` show it |
| First visit, from /link/source | The same, with the line "You sign in at classbeat, then come back to your classes. To finish connecting, start again from the app that sent you here." | 401 `not_signed_in` on `/link/source` | [sign-in](mockups/site-sign-in.html), layout only; the CI shots `site-sign-in-from-source-*` show it |
| Session ended | Note "Your session ended", "Sign in again. You come back to your classes, so open the page you were on again." above the form, and under "Sign in with classbeat" the line "You sign in at classbeat, then come back to your classes. Open the page you were on again." (a classbeat sign-in keeps no way back, ADR 0010, section 6; only the follower email link returns to the page) | 401 `not_signed_in` after a signed-in route answered in the same page's life | [ended](mockups/site-sign-in-session-ended.html) |
| Signed out | Note "You are signed out" | `POST sign-out` (204) | [signed out](mockups/site-signed-out.html) |
| Account deleted | Note "Your account was deleted", "Devices remove their saved classes the next time they connect" | `POST account/delete` (204) | [deleted](mockups/site-account-deleted.html) |

**A busy answer is sent again once** (ADR 0002, section 10). Three requests may meet one: the
signed passkey answer (`POST sign-in/passkey`), the link completion (`POST sign-in/complete`) and
the passkey addition (`POST passkeys`). A busy answer is a 429, or a 503 such as a proxy gives,
with `Retry-After` of at most 1 second. For the passkey sign-in it means another sign-in from the
same network connection was still being checked, and nothing was used up. The page waits for
`Retry-After`, then sends the same request once more, with no second prompt; its waiting state
("Waiting for a passkey", or the link's and the addition's own waiting text) stays on the page
meanwhile. What the resend brings is shown as usual: for the passkey sign-in, signed in, "Passkey
failed", "Passkey limit", or, when it is busy again, "Passkey wait" with "Please try again in a
moment"; for the other two, their own states. There is never a second resend. A 429 from the
options, or one with a longer wait or none, is not sent again. The request's body is held in the
page's memory for that one resend only: it is never stored and never logged.

**The last second of the failed sign-ins' limit.** A refusal for that limit in the last second of
its window also carries `Retry-After: 1`, and the page cannot tell it from a busy answer. It is
treated as busy: one resend, which the new window checks afresh, and the neutral "Passkey wait"
words only if that is busy again. Those words are still true, and they name no failed sign-ins.

**One heading for every passkey 429.** "Too many sign-in requests" heads the limit, the wait and
the busy plate alike, because the page cannot always tell them apart (the last second above). The
busy plate only appears after the resend was refused too, so the person has waited once already.
A softer "One moment" was weighed and not taken.

**The "or" and "Try again".** The "or" between the email form and the passkey button, inside the follower group, is a label:
14 px, `--light-3`, held to 4.5 : 1 (S1, S2), between two 1 px lines in `--stage-line` that run to the edges of the 28 em form, with 20 px above and below it. The line "A passkey uses this device's fingerprint, face or screen lock." sits 12 px under the passkey button (the first mock-ups drew it touching the button). "Try again" on a plate, "Passkey failed" included,
is a quiet, outlined button. Where a mock-up shows a larger "or" or a filled "Try again", this
text and S1 and S2 hold.

### Classes

| State | What the person sees | Route | Mock-up |
|---|---|---|---|
| List | "Classes" and the count, the filter (from 8 classes), column labels, one row per class: title (a link), length `m:ss` or `h:mm:ss`, source, changed date. **Title A to Z**, case and accents ignored, equal titles by id; never by date or use (rules 10 and 13) | `GET classes` | [classes](mockups/site-classes.html) |
| Loading | "Loading your classes…" | `GET classes`, every page | [loading](mockups/site-classes-loading.html) |
| Empty | "No classes yet", how classes arrive ("In classbeat, choose Connect player"), a button to Linked apps | `GET classes` | [empty](mockups/site-classes-empty.html) |
| Class details | Title; length, sport, music source and song count, source, changed date; **the actions row** ("Play on this device", then "Delete class"); **Time in zone** (zone number in an outlined box, name, time); **Songs** (number, title, artist, length); **Intervals** (start and length, zone as number and name, cadence and position or the running target, the cue text). Read only | `GET classes/{id}` | [detail](mockups/site-class-detail.html) |
| Delete, confirming | Panel "Delete this class?", "It is removed from your library at once, and from each of your devices when it next syncs. It cannot be undone here.", "Keep the class" (default, focused), "Delete class" | `DELETE classes/{id}` | [delete](mockups/site-class-delete.html) |
| Deleted | Back on the list with the note "Deleted “*title*”", "Your devices remove it the next time they sync"; the selection is not kept | 204 | [deleted](mockups/site-classes-deleted.html) |
| Not found | "That class is not here": a deleted class, an unknown id, another account's id and a removal marker all give this | 404 `not_found` | [not found](mockups/site-class-not-found.html) |

**The actions row on class details** sits under the title and the facts line and before "Time in
zone". "Play on this device" comes first and "Delete class" second, 12 px apart, each at its own
width, never stretched. **On a narrow screen they stack, they do not wrap mid-label:** when the
two do not fit side by side they sit one under the other, 12 px apart, left-aligned, each as wide
as its own label (so at 390 px they are different widths, which is fine under S7), and at 200 %
text a long label takes two lines inside its own button (S7). Both are the quiet, outlined
button: "Delete class" keeps its style, and neither is the filled primary. "Play on this device" is
a real link to `/play#<class id>`, loaded in full (an ordinary page load, not opened in place by
the site's router), so the play page starts clean. It carries words only, no icon, and meets S7
and S8. It shows only when the class exists and has a canonical id: not while loading, not on an
error and not on "That class is not here". While the delete panel is open the row is replaced by
the panel, as today.

Notes: the route answers latest change first, 50 to 200 to a page. The page reads every page and
sorts here, so the order is the title's (see "What the backend would need"). Removal markers carry no
title and are not shown. Every row is one link of at least 44 px height. **No zone colour is used
on the site**: zones are shown as an outlined number and a name (check S4). The planned-load figure
is left out until its name is chosen (rule 9).

### Devices and pairing

| State | What the person sees | Route | Mock-up |
|---|---|---|---|
| List | "Devices" and the count, "Pair a device", one row each: name, platform and version as the app sent them, paired date, last used or "Not used yet", "Revoke" | `GET devices` | [devices](mockups/site-devices.html) |
| Empty | "No devices yet", the steps in the player, "Enter a code" | `GET devices` | [empty](mockups/site-devices-empty.html) |
| Revoke, confirming | The row becomes a panel: "Revoke “*name*”?", "It stops getting classes at once. The classes saved on it are removed the next time it connects." "Keep it" (default), "Revoke device" | `DELETE devices/{id}` | [revoke](mockups/site-devices-revoke.html) |
| Revoked | Note "Revoked “*name*”" and the shortened list | 204 | [revoked](mockups/site-devices-revoked.html) |
| Enter a code | "Type the code shown in the player on your computer", one field for the eight letters (shown in the number face, 32 px, `BCDF-GHJK` style, dashes and case ignored), "Continue". The code is typed, never in the address, and the hint says to type only a code seen on one's own screen | none until Continue | [pair](mockups/site-pair.html) |
| Not a code | Field error "That is not a pairing code. A code has eight letters." | 422 `invalid_code` | [invalid](mockups/site-pair-invalid-code.html) |
| Code not found | Plate "That code was not found": used once, runs out after 10 minutes, and "after five wrong codes in a row this page closes for 15 minutes". **One answer** for a wrong code, an ended or decided pairing and a closed form, because the route gives one; the page does not count tries itself | 404 `pairing_not_found` | [not found](mockups/site-pair-not-found.html) |
| Found | "Pair this device?", **who asks** (platform and version) in a box, "Confirm only if this code is on your own screen right now", the code at 44 px (`min(2.75rem, 18vw)`, never wrapping onto a second line) so it can be compared, a name field (1 to 40 characters, prefilled with the platform's name), "Pair this device" and "Not this one". The safe action, "Not this one", is as easy to reach as the other | `POST pairing/find`, then `POST pairing/decide` | [found](mockups/site-pair-found.html) |
| Paired | Note "“*name*” is paired", "The player picks it up within a few seconds. You can close this page." | 200 `approved` | [approved](mockups/site-pair-approved.html) |
| Refused | Note "Nothing was paired" | 200 `denied` | [denied](mockups/site-pair-denied.html) |
| Too many devices | Plate "You have 10 devices already", revoke one then start again in the player, "Go to devices" | 409 `too_many_devices` | [limit](mockups/site-pair-too-many-devices.html) |
| Name not valid | Field error under the name ("A name needs 1 to 40 characters") using the field pattern | 422 `invalid_name` | the field pattern of [invalid](mockups/site-sign-in-invalid-email.html) |

### Account

**Sessions** ([mockups/site-account-sessions.html](mockups/site-account-sessions.html)): the
browsers signed in, each with the browser's name, started and last used. **The name is the
browser family alone** ("Firefox", "Safari", "Chrome", "Other"), as the backend sends it: never "Firefox
on Windows", because the backend reads no operating system and the page invents none. **Dates** read
"today", "3 Nov", and with the year when the date is in another calendar year ("9 Dec 2025"), here
and on the lists of devices, passkeys and linked apps; the
older mock-ups drew "just now", which this text overrides. This browser carries the tag
"This browser" (a word and an outline, never colour) and its button reads "Sign out"; the others
read "End session". "Sign out everywhere" is below. Routes: `GET sessions`, `DELETE sessions/{id}`,
`POST sign-out`, `POST sessions/end-all`. "Sign out everywhere" opens the panel "Sign out
everywhere?", "Every browser is signed out, this one too. Devices running the player stay paired."
([mockup](mockups/site-account-sessions-end-all.html)); it needs a recent sign-in (below). Ending
one other session removes its row at once and shows the note "Ended the session in *browser*", with
the line "That browser is signed out." ([mockup](mockups/site-account-sessions-ended.html)); focus goes
to the next row, or the one before when the last went, or to "Sign out everywhere" when none is left.

**Passkeys.** An instructor signs in with classbeat, and adding a passkey is closed for the account
(ADR 0010, section 7); a passkey that is already listed can still be renamed and removed. The page
does not know that before the first press: `GET passkeys` does not say whether adding is open, so
"Add a passkey" is offered until the backend answers 403 `passkeys_closed`, and then it is gone for
the rest of the page view (kept in memory only, nothing stored). If the contract later says it
from the start, the page shows the closed state at once, with the same words and mock-ups. The
page never says that an email link "always works": that is untrue for instructors, and it
contradicts "You sign in with classbeat" on the same page. Its explanation is: "A passkey signs
you in with this device's fingerprint, face or screen lock. Accounts that run classes sign in with
classbeat and cannot add one."

| State | What the person sees | Route | Mock-up |
|---|---|---|---|
| List | "3 of 10 passkeys", "Add a passkey", rows with name, added date, last used or "Not used yet", "Rename", "Remove" | `GET passkeys` | [passkeys](mockups/site-account-passkeys.html) |
| None | The explanation, "You have no passkeys yet." and "Add a passkey" | the same | [empty](mockups/site-account-passkeys-empty.html) |
| Add | A panel with a name field (1 to 40 characters) and "Add passkey", "Cancel"; focus is in the name field (a form panel, see the focus rule); at 390 px both buttons are full width and stacked; the browser's prompt follows | `POST passkeys/options`, then `POST passkeys` | [add](mockups/site-passkey-add.html) |
| Added | Note "Passkey added", "We emailed you to say a passkey was added" (ADR 0002 section 6) | 200 | [added](mockups/site-passkey-added.html) |
| Not added | Plate "The passkey was not added", "Nothing was saved", "Try again" | cancelled, or 422 | [failed](mockups/site-passkey-add-failed.html) |
| Rename | The row turns into a field with "Save" and "Cancel"; focus in the field | `PATCH passkeys/{id}` | [rename](mockups/site-passkey-rename.html) |
| Remove, confirming | Panel "Remove “*name*”?", "You can no longer sign in with it.", "Keep it" (default), "Remove passkey" | `DELETE passkeys/{id}` | [remove](mockups/site-passkey-remove.html) |
| At the limit | Note "You have 10 passkeys", the add button disabled with its reason in words | list | [limit](mockups/site-passkeys-limit.html) |
| **Not available for this account** | Plate "Passkeys are not available for this account", "You sign in with classbeat. Passkeys already listed here can still be renamed and removed." **No button on the plate**: no sign-in again can open adding, so it never asks to confirm and never shows "Confirm it is you". Focus goes to the plate. Below it the count and the list, unchanged. "Add a passkey", the explanation, the "none yet" line and the limit note are gone. The same from the options step and from the registration step (the CI shots `site-passkey-add-closed` and `site-passkey-add-closed-register` hold the same screen); nothing is sent again and the page does not leave | 403 `passkeys_closed` from `POST passkeys/options` or `POST passkeys` | [not available](mockups/site-passkey-add-closed.html) |
| Not available, after a removal | After a rename or a removal clears the plate, the page still says why there is no add button, in a **reason line**: the hollow square and one sentence, "Passkeys are not available for this account. You sign in with classbeat.", 18 px, `--light-1`, not a plate and not a note (no box, no `role`; it is a fact, not an event). It sits where "Add a passkey" would be: under the page's note or heading, above the count, with 16 px above and below. A paragraph of plain text in that place is not allowed. **As built (#508):** `passkeys.ts` writes a plain paragraph with three sentences ("… You sign in with classbeat. Passkeys already listed here can still be renamed and removed."). **Specified for #511, not yet built:** the hollow square and the two sentences above; the site build changes it | list, after `DELETE passkeys/{id}` | [reason line](mockups/site-passkeys-closed-removed.html) |

**Linked apps.** "An app you link can send classes to your account and remove the ones it sent. It
sees nothing else." Rows: name, linked date, last used or "Not used yet", "Revoke"; "1 of 5 apps".
Routes: `GET source-links`, `DELETE source-links/{id}`. States: [list](mockups/site-account-links.html),
[none](mockups/site-account-links-empty.html) ("In classbeat, choose Connect player"),
[revoke, confirming](mockups/site-account-links-revoke.html) ("It can no longer send classes. The
classes already in your library stay.").

**Connect an app** (`/link/source`, narrow). On load `POST source-links/check`; then "Connect
*name*?", what it will be able to do (three bullets from the scope: send classes, remove the ones it
sent, read its own send counts) and one sentence that it sees nothing else, "Connect *name*"
(focused) and "Cancel" (to Linked apps; redirects nowhere). The button sends `POST
source-links/approve`; the page then goes to the address the route returns, and shows a note with
a "Back to *name*" button for when that is blocked. The app's name comes from the route, as text.
States: [ask](mockups/site-link-source.html), [done](mockups/site-link-source-done.html),
[not valid](mockups/site-link-source-unknown.html) (400 `unknown_source`: plate, nothing redirects,
no detail about why), [5 apps already](mockups/site-link-source-limit.html) (409 `too_many_links`).

**Your data.**

| State | What the person sees | Route | Mock-up |
|---|---|---|---|
| Page | "Export your data" (what the file holds), "Download export", "You can export 3 times a day. The file is made when you ask and is not kept." Then "Delete your account", the consequence, "Delete my account…" | | [data](mockups/site-account-data.html) |
| Export working | A hollow circle and "Making your export. Your browser saves it when it is ready." under the explanation; "Download export" disabled so only one export is under way | `POST account/export`, pending | [working](mockups/site-account-export-working.html) |
| Export started | Note "Your export has started", the file name `class-player-export.json`, "If the file looks cut off, ask for the export again" (the stream stops without an error page) | `POST account/export` | [started](mockups/site-account-export-started.html) |
| Export limit | Plate "No more exports today", "try again in about N hours" from `Retry-After`; the button disabled | 429 | [limit](mockups/site-account-export-limit.html) |
| Delete, confirming | Panel "Delete your account?", what goes, "Type your email address to confirm", the field, then **"Keep my account" first, filled and focused**, and "Delete everything" second, outlined and off until the field has text. Esc keeps the account. See the focus rule in "What every page has" | `POST account/delete` | [delete](mockups/site-account-delete.html), [typed](mockups/site-account-delete-typed.html) |
| Not the address | Field error "That is not the email address of this account. Nothing was deleted."; focus returns to the field | 422 `confirmation_mismatch` | [mismatch](mockups/site-account-delete-mismatch.html) |
| Delete, confirming, no email | An account with no email (`GET me` answered `email: null`, ADR 0010, section 8). The same panel and the same order, with three strings changed: the consequence ends "Type “your classbeat account” to confirm.", the field label is "Type “your classbeat account”", and the field is a **plain text field** (not an email field), `autocomplete=off`, `maxlength=254`. "Keep my account" first, filled and focused; "Delete everything" off until the field has text; Esc keeps the account. Everything else is as for the email | `POST account/delete` | [no email](mockups/site-account-delete-no-email.html) |
| Typed, no email | The words typed (any case, with spaces around them); focus in the field; "Delete everything" on. The page does not compare them: the server does | `POST account/delete` | [typed](mockups/site-account-delete-no-email-typed.html) |
| Not the words | Field error "That is not “your classbeat account”. Nothing was deleted."; focus returns to the field; the typed text is kept | 422 `confirmation_mismatch` | [not the words](mockups/site-account-delete-no-email-mismatch.html) |

| Confirm it is you | The plate heads the whole page, above "Export your data", whichever action asked (see "Messages head the page"); the page below it is unchanged and nothing is repeated. Its one action is "Confirm with classbeat" (below) | 403 `recent_sign_in_required` | [confirm](mockups/site-account-data-confirm.html) |
| Deleted | The signed-out page with the note "Your account was deleted" | 204 | [deleted](mockups/site-account-deleted.html) |

**The server compares the typed text, never the page.** "Delete everything" is enabled once the
field is not empty, and the server decides, ignoring case and surrounding spaces. Your data loads
`GET me` first, and from it the page learns only **whether the account has an email**, to choose
between the two panels above. The address itself is never kept, shown or sent; the page holds no
copy of it to compare. A `me` body the page does not understand (no `email`, or neither a text nor
null) shows the server fault plate, as a refused first request does ([server](mockups/site-error-server.html)).
The phrase is always in curly quotes and always the same words as the desktop app's pairing screen
shows for an account with no email: "your classbeat account". Where an address would have been
shown, these words stand in its place, in every string, with no variation of case or wording.

**Confirm it is you.** Export, account deletion and "sign out everywhere" need a sign-in within
the last 10 minutes (ADR 0002, section 4; ADR 0010, section 5), met by a fresh sign-in at
classbeat. The email link and a passkey cannot confirm it for an instructor (ADR 0010, section 7),
so the plate offers neither. When a change answers 403 `recent_sign_in_required`, whichever page it
came from, the plate heads the page (see "Messages head the page"). The action is not repeated for
the person. classbeat's sign-in lands on `/classes` (ADR 0010, sections 5 and 6), so the person
goes back to the change by hand and makes it again; the plate says so in words, and nothing is
promised that the page cannot do. There is no "You signed in again" note: the page the person left
is not the page they come back to.

| State | What the person sees | Route | Mock-up |
|---|---|---|---|
| Confirm it is you | Plate "Confirm it is you", "For this change you need to have signed in within the last 10 minutes. Sign in again with classbeat, which takes you to your classes, then come back here and make the change again.", and one button, **"Confirm with classbeat"**. No "Use a passkey", no "Email me a link". Focus goes to the plate. The same from the registration step of a passkey (the CI shot `site-recent-sign-in-register`) | 403 `recent_sign_in_required` | [confirm](mockups/site-recent-sign-in.html) |
| Opening classbeat | **One message, at the head of the page, and only one.** The plate is replaced by the working line "Opening classbeat…" (hollow circle and words) with the small line "Nothing was changed here." under it. The button is gone with the plate: it appears neither as a disabled button nor as a second line "Opening classbeat" under the plate. Focus goes to the line. The page is left a moment later. **As built (#508):** `confirm.ts` keeps the plate, relabels its button "Opening classbeat…" (disabled) and adds the line "Opening classbeat. Nothing was changed here.", so the same words show twice. **Specified for #511, not yet built:** the one line above; the site build changes it, and a screenshot of the as-built state fails this row | `POST sign-in/classbeat/start` with `{"purpose":"reauth"}` and no `return_to`, pending | [opening](mockups/site-recent-sign-in-opening.html) |
| Not opened | The failed plate **replaces** the "Confirm it is you" plate; it does not stack under it. Its words: "That did not work, and it was not your doing" with the server fault's detail (5xx, or an address the page does not accept); "Please wait a little", "You have asked for too much in a short time. Try again in about N minutes. Nothing was changed." (429); "You are offline", "Check your connection, then try again." (offline). **The plate's button keeps the label "Confirm with classbeat"** and never becomes "Try again": it does the same thing again. A 401 is not a failed plate: it goes to Sign in with "Your session ended" | 5xx, 429, offline, or a start with no usable address | [not opened](mockups/site-recent-sign-in-failed.html) |

**A label that ends in "…" keeps it.** "Opening classbeat…", "Delete my account…" and every other label
or line that ends in an ellipsis use the real character (U+2026), never three full stops, and
the last word and the ellipsis are one unbreakable unit. At 390 px and at 200 % text the rest of
the text may wrap, but the "…" never starts a line.

### Errors

| State | What the person sees | When | Mock-up |
|---|---|---|---|
| Too many requests | Plate "Please wait a little", the wait from `Retry-After` in minutes, "Nothing was changed", "Try again" | 429 with `Retry-After` | [429](mockups/site-error-too-many.html) |
| Offline | Plate "You are offline": what is shown may be out of date, changes wait; the page tries again by itself when the browser says it is online, and "Try again". Content already shown stays; a button that needs the server is disabled, and **the plate is its reason**: it carries no words of its own. The plate follows the panel's heading (it is not squeezed in directly above the buttons, so the panel reads heading, plate, content, buttons), so on class details the offline "Delete class" is disabled under the plate "You are offline" and the button says nothing more (words on both would repeat each other, and the label must stay what the press does). **As built (#430):** only "Delete class" works this way; "Download export" is disabled only while working or at the limit, and the list-state "Add passkey" (the button that opens the add form) only at the 10-passkey limit. **Specified for #441, not yet built:** "Download export" and that list-state "Add passkey" are also disabled while offline, with the plate as their reason and `aria-describedby` pointing at it ([add passkey offline](mockups/site-passkey-add-offline.html), the #441 target); where a limit note or plate is already their reason, that one stays. The add form's submit button ("Add passkey" inside the panel) keeps its current offline `aria-describedby`. The disabled button points at that plate with `aria-describedby`, so a screen reader hears the reason with the button; "Keep the class" stays on, so the person can leave. Until the classes page lands (the second website issue) there is no content to keep, so the plate sits under the page title alone; this state is checked again with the class list shown when it does | A request fails with no answer | [offline](mockups/site-error-offline.html) |
| Server fault | Plate "That did not work, and it was not your doing", "Try again in a moment. If you were changing something, check that it happened before you repeat it." No code, no technical word | 5xx, or an answer the page does not understand | [server](mockups/site-error-server.html) |
| Not found | "That page is not here", a button to Classes. No section of the header is marked: no 3 px bar and no `aria-current`, because the page is none of them. **The header has the name only, with no links and no "Sign out", unless the page knows someone is signed in** (a signed-in route answered in the same page's life, and no sign-out, deletion or 401 since); then it has the links and "Sign out". No request is made to find out. The CI shots `site-error-not-found-*` show the first and `site-error-not-found-signed-in-*` the second. The mock-up shows the second, with no section marked, as this row says | An address the site does not have | [404](mockups/site-error-not-found.html) |

A 403 `cross_site_request` is not shown as such: it is the server-fault page.

## Keyboard

All of it works with the keyboard alone, in reading order. Links and buttons are real `a` and
`button` elements; a form submits with Enter.

| Key | Where | Does |
|---|---|---|
| Tab, Shift+Tab | everywhere | Skip link, header, content, in reading order; the account sub-links are one group of links |
| Enter, Space | a button | Does it; a link takes Enter |
| Esc | a confirmation panel, the rename field, the add-passkey panel | Cancels and returns focus to the control that opened it. While a request is under way it does nothing |
| `/` | the class list, from 8 classes | Focuses the filter (not while typing in a field) |
| Enter | the pairing code field | Continue |

After an action the focus goes somewhere that exists: to the panel heading when one opens, to the
note when it appears, to the next row when a row goes, to the page heading after a deletion
returns to the list. The focus ring is 3 px `--light-1` with a 3 px gap, above 17 : 1 against
black (S8).

## What a screen reader is told

The site has **one** live region (`role="status"`, polite), visually hidden, in the document from
the start ([index.html](../../web/src/site/index.html)), and so has the web player page
([play](../../web/src/play/index.html)), which is built from the same blocks. Every page, and the
room screen, is put beside it, never in its place. No plate, note, working line or count is a live region of its own. The rule is
[spoken.ts](../../web/src/site/core/spoken.ts).

| Event | Words |
|---|---|
| A plate | Its head and detail (not its buttons) |
| A note | Its head and detail |
| A working line | Its sentence |
| The filter's line on the class list | "3 of 12 classes", "No class has that in its title" |

**The order, what matters most first:** a plate (something needs the person), then a note (what
was done), then a working line (what is under way), then the filter's count.

Each is said once, and again when its cause happens again (a second try that fails the same way),
never because the page draws it again. A standing note, such as the limit of ten passkeys, is said
once, when it first applies. Nothing is said for what the page shows when it is opened, loaded anew
or brought back by the browser; as a page is left, the region is emptied and what waits is dropped. A page opened
within the site is a change, so its working line, plate or note is said. What has gone before its
turn is not said. Words stay as long as the companion's do (companion.md, "Words have their time").
A plate or note that also takes the focus may be read by the screen reader as it takes it.

## Motion

None. Nothing animates: no spinner (a hollow circle and words mean working), no transition on a
panel or a note, no smooth scrolling. So there is no reduced-motion variant to keep.

## Wording

Sentence case; no full stop on a status line, a button or a heading; full sentences keep theirs.
Plain words; no code names (`409`, `too_many_devices`) are ever shown. "Sign in", not "log in".
Buttons say what the press does ("Revoke device", not "OK"). The consequence of a destructive
action is in the confirmation, in the person's terms (what is lost, when the devices find out).
No legal text, no marketing text, no "we value your privacy".

Notes and working lines added as the pages were built (exact words; the product holds them in
its word tables, and a change of words is a change of this table):

| Where | Kind | Words |
|---|---|---|
| Sessions, after ending another browser | Note | "Ended the session in *browser*", then "That browser is signed out." |
| Your data, while the export is made | Working | "Making your export. Your browser saves it when it is ready." (two sentences, so it keeps its full stop) |
| Your data, a wrong address | Field error | "That is not the email address of this account. Nothing was deleted." |
| Class details, deleting | Working | "Deleting the class…" |
| Class list, after deleting | Note | "Deleted “*title*”" ("Deleted the class" when the title was not known), then "Your devices remove it the next time they sync" |
| Devices, after revoking | Note | "Revoked “*name*”", then "The classes saved on it are removed the next time it connects." |
| Passkeys, after removing | Note | "Removed “*name*”", then "You can no longer sign in with it." |
| Any account page, while classbeat opens | Working | "Opening classbeat…", then "Nothing was changed here." (one message, at the head of the page) |
| Passkeys, adding closed | Plate | "Passkeys are not available for this account", then "You sign in with classbeat. Passkeys already listed here can still be renamed and removed." |
| Passkeys, adding closed, plate gone | Reason line | "Passkeys are not available for this account. You sign in with classbeat." |
| Sign in, classbeat refused | Plate | "The sign-in with classbeat did not finish", then the reasons of the row, ending "Nothing was changed." |
| Your data, a wrong phrase (no email) | Field error | "That is not “your classbeat account”. Nothing was deleted." |

## Measurable criteria

Checked by [mockups/measure.js](mockups/measure.js) on every state at 390, 820 and 1280 px (and at
320 for the main states), at the page's full height; the product's CI screenshots are held to the
same numbers. The font sizes are those at the browser's default text size.

| # | Check | Number |
|---|---|---|
| S1 | Cap height of text (a capital H), in pixels, for the size it is set in | Page title (Big Shoulders 32 px phone, 40 px from tablet): at least 21 px. Headings (26 px): 17 px. Row titles (20 px bold): 13 px. Body text and buttons (18 px): 12 px. Field labels, hints, details, dates (16 px): 10 px. Labels (14 px): 9 px. Lengths and times (Big Shoulders 22 to 26 px): 17 px. The pairing code (32 px in the field; 44 px when shown, capped at `min(2.75rem, 18vw)` and never wrapped): 26 px. **No text is set below 14 px**, and nothing below 16 px except a label |
| S2 | Contrast of text against the pixels behind it, worst pixel | At least 7 : 1 for everything except labels (14 px, `--light-3`): at least 4.5 : 1. Disabled text is `--light-2` and still 7 : 1. Measured worst pixel on the mock-ups: 7.2 : 1 |
| S3 | What is visible at once, at 390 × 844 and at 1280 × 800 | The header and the page title; for a list, the first three rows and the primary action; for a form, every field and its button without scrolling at 1280 and with at most one scroll at 390; for a confirmation, the whole panel, with the consequence and both buttons |
| S4 | Colour | **No hue anywhere**: the checker's "hue outside a zone" test passes with no zone on the page. A zone is a number in an outlined box and a name |
| S5 | Words with every marker | Every plate, note, status and tag has its words beside it; selection and "current" are a bar, an outline or a word |
| S6 | Nothing is cut | No text is cut or ellipsised; a title wraps, up to four lines at 390 px |
| S7 | Controls | Every button, field, link in a row and header link is at least 44 px high (the primary and form buttons 48 px), with at least 8 px between two |
| S8 | Focus | 3 px outline in `--light-1`, offset 3 px, on every control; never removed |
| S9 | Reflow | No horizontal scroll at 320 px wide, and at 200 % text size |
| S10 | Motion | Nothing animates (the checker's flash-rate and reduced-motion tests pass with no exemption) |
| S11 | Text | All text is live text; nothing is baked into a picture |
| S12 | Structure | One `h1` and one `main` per page; every field has a label; headings do not skip a level |
| S13 | Ellipsis | A label or line that ends in "…" uses U+2026 and keeps it joined to its last word at 390 px and at 200 % text; the "…" never starts a line |
| S14 | The sign-in page (#511) | At 390 × 844 the header, the title, "Sign in with classbeat" and the line under it are in view without scrolling, and at 1280 × 800 so is the whole follower group down to the passkey line. Exactly one filled button on the page. "Sign in with classbeat" is 18 px bold (cap height at least 12 px, S1) and 48 px high; the follower group's heading is 26 px (cap at least 17 px) and its sentence 18 px (12 px). The working line "Opening classbeat…" is 18 px (12 px), "Nothing was changed here." and the reason line's small text 16 px (10 px) and 18 px (12 px). Contrast 7 : 1 for all of them (S2) |

## What the backend would need (not blocking the design)

Nothing here changes a route this spec relies on; each is a gap the Orchestrator may put into the
web issue or a backend issue.

1. **The passkey routes** (issue #130) are working names; see above.
2. **The site never shows the account's email.** `GET me` tells the page only whether an email
   exists (an instructor may have none, ADR 0010, section 8), to choose the deletion panel; the
   address is never kept or shown. If "signed in as" is wanted, that is a new decision.
3. **Title order.** `GET classes` pages by latest change. Until it has a title-ordered cursor the
   page loads every page and sorts here; with many thousands of classes that is slow, and a
   server order would be better. The page lists 100 rows and then "Show 100 more" past that.
4. **The list says which source by id only** (`classbeat`); the display name is known for linked
   apps (`GET source-links`). Until a class carries a name, the id is shown as it is.
5. **No "this device" mark** exists for devices (a browser is not a device), so none is shown.
6. **Pairing wording.** The name field is prefilled from the platform ("macOS computer"); the
   mock-up shows a typed name.
7. **The sessions list sends the browser family only** ("Firefox", "Safari", "Chrome",
   "Other"), as `GET sessions` gives it. The rows read "Firefox", never "Firefox on Windows". If
   the operating system is wanted, the backend would have to read and send it; until then the page
   shows the family as it is and adds nothing (#421).
8. **The "download the application" link** of plan section 5 is not in issue #131 and not
   designed here.
9. **The account kind is not in the contract.** `/me` and `GET passkeys` do not say whether adding
   a passkey is open, so "Add a passkey" shows until the first `passkeys_closed` (#508). A field
   such as `can_add` would show the closed state from the start, with the words already
   specified here. Not blocking. Until then, adding checks a recent sign-in before it checks
   `passkeys_closed`: an instructor more than 10 minutes after sign-in sees "Confirm it is you",
   makes the round trip to classbeat and only then "Passkeys are not available". Checking
   "closed" first, or the field, removes that detour.
10. **Followers and "Confirm it is you".** The plate offers classbeat only, because that is the
    only confirmation built. How a follower account confirms is for the follower decision
    (ADR 0010, section 7), and not specified here. The follower group on the sign-in page is a
    block that can be dropped without touching the classbeat block above it, if followers do not
    ship. The follower account kind does not exist yet: today the backend refuses every email-link
    and passkey sign-in (ADR 0010, section 7), so the group describes a path that is closed until
    the follower decision.

## What the site never shows (plan section 3)

| Rule | How these pages keep it |
|---|---|
| 1. Displays a finished class and nothing more | Class details are read only: no edit, reorder, song choice or interval change |
| 2. Software only, never controls equipment | Nothing refers to a bike or a machine; "device" means a computer running the player |
| 3. Spotify's music stays in Spotify's app | The page names the music source and lists songs as text; nothing plays or loads |
| 4, 5. No road, ribbon, terrain or moving viewpoint | No scene and no sensor value |
| 6. Its own look | Plain text on black; no rings, circles, bars against a line, no other player's palette or names |
| 7. Colour is the planned zone | No hue at all (S4); a zone is a number and a name |
| 8. No hand-position icons, no "adjust by heart rate" | The details show `seated` or `standing` as the word the class holds, never as an icon, and no heart-rate advice |
| 9. Own names for load figures | No load figure is shown until its name is chosen |
| 10, 11. Cues are written at design time; nothing from past sessions | The cue text is the class's own; no history, "recently used", suggestions or counts of plays |
| 12. No camera | None |
| 13. Rider data one way; no ranked list | No rider appears on any page; classes are in alphabetical order |
| 14, 15. Join code, no team games | The pairing code is for a device, not a class; no games |
