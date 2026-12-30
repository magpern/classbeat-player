// Ported from docs/design/mockups/rider-checks.js: the rider page's own checks (docs/design/rider.md,
// "Measurable checks"). Text heights and contrast are the companion's (companion-checks.js); these
// are the page's: touch targets (R4), what it may do (R5), one screen (R6), what must be visible at
// once (R11) and nothing that draws a rider (R12). Runs inside the page (page.evaluate).
// arg.form: the state may scroll vertically (the keyboard is up). Returns [check, result] rows.

export default function riderChecks(arg) {
  const KEY_MIN = 64, KEY_GAP = 12;
  // The page sends nothing after joining but hello (ADR 0007 section 1); these are its own actions,
  // none of which sends a command, and none touches equipment (rule 2). The four sensor actions only
  // open the browser's list, reconnect or let go of the rider's own sensor (sensors.md).
  const ACTIONS = ['join', 'forget', 'remember', 'my_numbers', 'done', 'retry', 'sensors', 'sensors_add', 'reconnect_sensor', 'disconnect_sensor'];
  const rows = [];
  const shown = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return c.display !== 'none' && c.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  const label = (el) => (el.textContent.trim() || el.id || el.className).slice(0, 16);
  const targets = [...document.querySelectorAll('.key, .input')].filter(shown);
  const small = targets.filter((el) => { const r = el.getBoundingClientRect(); return r.height < KEY_MIN - 0.5 || r.width < KEY_MIN - 0.5; });
  rows.push([`touch targets at least ${KEY_MIN} x ${KEY_MIN} px`, small.length ? 'FAIL ' + small.map((e) => `${label(e)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`).join(', ') : 'ok']);
  const close = [];
  for (let i = 0; i < targets.length; i += 1) {
    for (let j = i + 1; j < targets.length; j += 1) {
      const a = targets[i].getBoundingClientRect(), b = targets[j].getBoundingClientRect();
      const sep = Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
      if (sep < KEY_GAP - 0.5) close.push(`${label(targets[i])} / ${label(targets[j])} ${sep.toFixed(1)}`);
    }
  }
  rows.push([`at least ${KEY_GAP} px between targets`, close.length ? 'FAIL ' + close.join(', ') : 'ok']);
  const keys = [...document.querySelectorAll('[data-action]')];
  const bad = keys.filter((k) => !ACTIONS.includes(k.dataset.action)).map((k) => k.dataset.action);
  rows.push(['only the page\'s own actions, no command', bad.length ? 'FAIL ' + bad.join(', ') : 'ok']);
  const de = document.documentElement;
  const side = de.scrollWidth > innerWidth + 0.5 || document.body.scrollWidth > innerWidth + 0.5;
  const tall = Math.max(de.scrollHeight, document.body.scrollHeight) > innerHeight + 0.5;
  rows.push([arg.form ? 'no sideways scroll (a form may scroll down)' : 'one screen, no scroll', side || (tall && !arg.form) ? `FAIL ${de.scrollWidth}x${de.scrollHeight}` : 'ok']);
  // What must be visible at once in the class view (rider.md, "Content").
  const run = document.querySelector('.run');
  if (run && document.querySelector('.count')) {
    const need = ['.gel .gel-num', '.gel .gel-name', '.count', '.effort', '.next', '[data-action=my_numbers]'];
    const missing = need.filter((q) => { const el = document.querySelector(q); return !el || !shown(el) || el.getBoundingClientRect().bottom > innerHeight; });
    rows.push(['visible at once', missing.length ? 'FAIL missing ' + missing.join(', ') : 'ok']);
    // Sensors (sensors.md, S4): every reading, every gauge, a plate or a line, and both keys.
    // With a sensor plate a lost measure's gauge may go, and the others all together (rider.md, "A sensor
    // plate, upright"); when each of them may is in rider-sensor-plate.test.ts.
    const plate = document.querySelector('.sens .splate');
    const live = [...document.querySelectorAll(plate ? '.sens .m:not(.lost) > .gauge:not(.none)' : '.sens .gauge:not(.none)')];
    const gauges = plate && !live.some(shown) ? [] : live;
    // The line under the readings may go where a dash says the same, and nothing stands for one that is
    // advice, where to add a number (rider.md, "Fitting steps"). A lost or silent sensor has a plate, a
    // dash or its own line, which is never advice.
    const line = [...document.querySelectorAll('.sens .hint')].filter((e) => shown(e) || !(e.matches('.advice') || document.querySelector('.sens .rd.none')));
    const sens = [...document.querySelectorAll('.sens .rd, .sens .splate, .sens .splate .h, nav [data-action]'), ...line, ...gauges];
    const off = sens.filter((el) => !shown(el) || el.getBoundingClientRect().bottom > innerHeight + 0.5).map((el) => el.className || el.dataset.action);
    rows.push(['sensors: visible at once', off.length ? 'FAIL missing ' + off.join(', ') : 'ok']);
  }
  // Rules 6 and 13: nothing on the page draws a rider, a count or a list of riders.
  const forbidden = document.querySelectorAll('canvas, svg, img, picture, video, [class*=ring], [class*=rank], [class*=riders], [class*=leader]');
  rows.push(['no ring, bar, count or list of riders', forbidden.length ? 'FAIL ' + [...forbidden].map((e) => e.className || e.tagName).join(', ') : 'ok']);
  return rows;
}
