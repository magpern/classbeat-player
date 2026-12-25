// What the large-text check reads from the rider page (docs/design/rider.md, "Large text"; issue
// #1363). Runs inside the page (page.evaluate), so it imports nothing. It measures what is drawn and
// tries a text or a dropped part one step larger; it does not know how the page fits its text.
// arg.scale: the phone's text size (1.5 at 150 %). arg.steps: the steps a text may be held at.
// arg.page: a page without the class, which may scroll down. arg.was: what this read at 100 %.

export default function riderLarge(arg) {
  // Read from its top: a field that has the focus is scrolled to.
  if (arg.page) document.body.scrollTop = 0;
  const main = document.querySelector('main');
  const view = document.documentElement;
  const [W, H] = [view.clientWidth, view.clientHeight];
  const canvas = document.createElement('canvas').getContext('2d');
  const css = (e) => getComputedStyle(e);
  const shown = (e) => e.getClientRects().length > 0 && css(e).visibility !== 'hidden';
  const clips = (e) => css(e).overflowX !== 'visible';
  const name = (e) => `"${(e.textContent || e.value || e.placeholder || e.className).trim().replace(/\s+/g, ' ').slice(0, 24)}"`;
  const EPS = 0.75;
  const wide = (e) => e.scrollWidth > e.clientWidth + 1;

  const groupOf = (e) => {
    if (!main.classList.contains('run')) return 'page';
    if (e.closest('.key')) return 'key';
    if (e.matches('.hint')) return 'hint';
    if (e.matches('.dt')) return 'detail';
    if (e.closest('.next ~ .next')) return 'more';
    if (e.matches('.effort .n')) return 'effort';
    if (e.matches('.gel-num, .gel-name, .gel-tg, .count, .when, .val, .next *, .splate .h, .done *')) return 'rest';
    return 'label';
  };

  /** Sideways the zone and the countdown have a column of their own: a text gives way for the height of its own column. */
  const lying = W > H;
  const plate = main.querySelector('.splate');
  const sideOf = (e) => (lying && e.closest('.effort') ? 'effort' : 'rest');
  const sides = lying ? ['effort', 'rest'] : ['rest'];
  /** The gauges that go only as the last thing: with a plate a lost measure's may go before (rider.md, "A sensor plate, upright"). */
  const LIVE = plate ? '.m:not(.lost) > .gauge:not(.none)' : '.gauge:not(.none)';

  /** The width of an ellipsis in the letters of `e`. */
  const dots = (e) => {
    canvas.font = `${css(e).fontWeight} ${css(e).fontSize} ${css(e).fontFamily}`;
    return canvas.measureText('…').width;
  };
  /** The characters of `e`'s own text with the box of each, those past a box that cuts it, and those its ellipsis stands for, left out. */
  const letters = (e) => {
    const out = [];
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    const box = e.getBoundingClientRect();
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      for (let i = 0; i < t.length; i += 1) {
        const range = document.createRange();
        range.setStart(t, i);
        range.setEnd(t, i + 1);
        const r = range.getClientRects()[0];
        const inside = !!r && (!clips(e) || (r.right <= box.right + 1 && (r.top + r.bottom) / 2 < box.bottom && (r.top + r.bottom) / 2 > box.top));
        out.push({ c: t.data[i], node: t, r, seen: inside });
      }
    }
    if (e.dataset.clamp && out.some((l) => l.r && !l.seen)) {
      const last = Math.max(...out.filter((l) => l.seen).map((l) => l.r.top));
      const end = box.right - dots(e) + 0.1;
      for (const l of out) if (l.seen && l.r.top > last - 2 && l.r.right > end) l.seen = false;
    }
    return out;
  };
  const before = new Map((arg.was ? arg.was.texts : []).map((t) => [t.key, t.size]));
  const keys = new Map();
  /** The words of `e` that break inside themselves. A device's name can hold a word no row is wide enough for at 100 %: it breaks at every size. */
  const broken = (e, all) => {
    const size = parseFloat(css(e).fontSize);
    const text = all.map((l) => l.c).join('');
    // A class code is one word, and so is a word with its hyphen.
    const words = e.closest('.code-line') || e.matches('.code-line *') ? /\S+/g : /[^ \n\u00a0-]+-?/g;
    const dev = e.closest('.dev .who') && e.closest('.dev');
    const row = dev ? dev.clientWidth - parseFloat(css(dev).paddingLeft) - parseFloat(css(dev).paddingRight) : Infinity;
    return [...text.matchAll(words)].filter((m) => {
      const word = all.slice(m.index, m.index + m[0].length).filter((l) => l.r);
      const tops = word.filter((l) => l.seen).map((l) => l.r.top);
      const ordinary = (word.reduce((sum, l) => sum + l.r.width, 0) * (before.get(keys.get(e)) ?? size)) / size;
      return tops.length > 1 && Math.max(...tops) - Math.min(...tops) > size / 2 && ordinary < row;
    }).map((m) => m[0]);
  };
  /** Each number that stands on another line than its unit. */
  const parted = (all) => {
    const text = all.map((l) => l.c).join('');
    return [...text.matchAll(/\d[ \u00a0](?:min|letters|characters|ridden|left|W|bpm|rpm|%)(?![a-z])/g)].filter((m) => {
      const [number, unit] = [all[m.index], all[m.index + 2]];
      return number.seen && unit.seen && Math.abs(number.r.top - unit.r.top) > unit.r.height / 2;
    }).map((m) => m[0]);
  };
  /** The ink of each line: from the letters' own height, as a line's box is higher than its letters. */
  const ink = (all) => {
    const lines = [];
    for (const l of all) {
      if (!l.r || !l.seen || !l.c.trim()) continue;
      const s = css(l.node.parentElement);
      canvas.font = `${s.fontWeight} 100px ${s.fontFamily}`;
      const m = canvas.measureText(l.c);
      const share = l.r.height / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
      const base = l.r.top + m.fontBoundingBoxAscent * share;
      const b = { x0: l.r.left, x1: l.r.right, y0: base - m.actualBoundingBoxAscent * share, y1: base + m.actualBoundingBoxDescent * share, top: l.r.top };
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.top - b.top) < 2 && b.x0 >= last.x0) {
        last.x1 = Math.max(last.x1, b.x1);
        last.y0 = Math.min(last.y0, b.y0);
        last.y1 = Math.max(last.y1, b.y1);
      } else lines.push(b);
    }
    return lines;
  };
  const meet = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > EPS && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > EPS;
  /** By how much two boxes are over each other, along the shorter way out. */
  const by = (a, b) => `(${Math.min(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)).toFixed(1)} px)`;
  const rect = (e) => { const r = e.getBoundingClientRect(); return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }; };
  const outside = (a, b, by) => a.x0 < b.x0 - by || a.x1 > b.x1 + by || a.y0 < b.y0 - by || a.y1 > b.y1 + by;

  const problems = [];
  const all = [...main.querySelectorAll('[data-tier]')];
  const els = all.filter((e) => !all.some((o) => o !== e && o.contains(e)) || e.matches('input'));
  const count = {};
  for (const e of els) {
    const words = e.matches('input') ? `input ${e.id}` : e.textContent.trim();
    count[words] = (count[words] ?? 0) + 1;
    keys.set(e, `${words}#${count[words]}`);
  }
  const read = new Map(els.map((e) => [e, shown(e) ? letters(e) : []]));
  const lines = new Map(els.map((e) => [e, ink(read.get(e))]));

  // Texts: whole on the screen (a page may go on below it), not cut, no word broken, none over another.
  const screen = { x0: 0, y0: arg.page ? -Infinity : 0, x1: W, y1: arg.page ? Infinity : H };
  for (const [i, e] of els.entries()) {
    if (!shown(e)) continue;
    for (const w of broken(e, read.get(e))) problems.push(`broken: "${w}"`);
    for (const w of parted(read.get(e))) problems.push(`on two lines: "${w}"`);
    if (lines.get(e).some((l) => outside(l, screen, 0.5))) problems.push(`off the screen: ${name(e)}`);
    if (clips(e) && !e.dataset.clamp && !e.matches('input') && wide(e)) problems.push(`cut: ${name(e)}`);
    // A designed ellipsis is held by the letters seen; its box is still inside what holds it.
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      if ((clips(a) || a.matches('.key, .splate, .plate, .gel, .link.alert, .dev')) && lines.get(e).some((l) => outside(l, rect(a), EPS))) problems.push(`out of its ${a.classList[0]}: ${name(e)}`);
    }
    for (const o of els.slice(i + 1)) {
      if (!e.contains(o) && !o.contains(e) && lines.get(e).some((a) => lines.get(o).some((b) => meet(a, b)))) problems.push(`over each other: ${name(e)} and ${name(o)}`);
    }
  }
  // Boxes that are drawn: none over another, and no text of another part over one.
  const boxes = [...main.querySelectorAll('.key, .gel, .splate, .plate, .link.alert, .pill, .gauge, .input, .dev, .key .st, .chip')].filter((b) => shown(b));
  for (const [i, b] of boxes.entries()) {
    if (outside(rect(b), screen, 0.5)) problems.push(`off the screen: the ${b.classList[0]} ${name(b)}`);
    for (const o of boxes.slice(i + 1)) if (!b.contains(o) && !o.contains(b) && meet(rect(b), rect(o))) problems.push(`over each other: the ${b.classList[0]} ${name(b)} and the ${o.classList[0]} ${name(o)}`);
    for (const e of els) {
      const over = e !== b && !b.contains(e) && !e.contains(b) && lines.get(e).find((l) => meet(l, rect(b)));
      if (over) problems.push(`over each other: ${name(e)} and the ${b.classList[0]} ${name(b)} ${by(over, rect(b))}`);
    }
  }
  // Wherever the reading is, its tick reaches no text over or under the gauge.
  for (const g of main.querySelectorAll('.gauge')) {
    const mark = g.querySelector('.mark');
    if (!mark || !shown(g)) continue;
    const way = { ...rect(g), y0: rect(mark).y0, y1: rect(mark).y1 };
    for (const e of els) if (lines.get(e).some((l) => meet(l, way))) problems.push(`over each other: ${name(e)} and where a gauge's tick can be`);
  }
  if (lying) for (const g of main.querySelectorAll('.gauge:not(.none)')) if (shown(g) && (rect(g).x1 - rect(g).x0 < 79.9 || rect(g).y1 - rect(g).y0 < 9.9)) problems.push(`a gauge of ${Math.round(rect(g).x1 - rect(g).x0)} x ${Math.round(rect(g).y1 - rect(g).y0)} px`);
  // The next rows are under a plate, and sideways the keys.
  const under = main.querySelector(lying ? '.keys' : '.coming');
  const plateAir = plate && under ? rect(under).y0 - rect(plate).y1 : null;
  if (plateAir !== null && plateAir < 7.5) problems.push(`the plate ends ${plateAir.toFixed(1)} px above the ${lying ? 'keys' : 'next rows'}`);
  for (const d of main.querySelectorAll('.d')) {
    const range = document.createRange();
    range.selectNodeContents(d);
    const digit = range.getBoundingClientRect().width;
    if (shown(d) && d.getBoundingClientRect().width < digit - EPS) problems.push(`a digit of ${digit.toFixed(1)} px in a cell of ${d.getBoundingClientRect().width.toFixed(1)}`);
  }
  const tall = Math.max(view.scrollHeight, document.body.scrollHeight);
  if (Math.max(view.scrollWidth, document.body.scrollWidth) > W + 0.5) problems.push(`scrolls sideways (${view.scrollWidth} px)`);
  if (tall > H + 0.5) {
    if (!arg.page) problems.push(`scrolls down (${tall} px)`);
    else if (!['auto', 'scroll'].includes(css(document.body).overflowY)) problems.push(`goes on below the screen (${tall} px) and cannot be scrolled`);
  }
  if (!arg.page && (main.scrollTop || view.scrollTop || document.body.scrollTop)) problems.push('is scrolled');

  // One step larger: what is too wide by itself, and what has room in the height.
  /** What shows of each text by its width: a wider text that takes it from another one is too wide. */
  const seenNow = () => els.map((e) => (e.matches('input') || !shown(e) ? 0 : letters(e).filter((l) => l.seen && l.c.trim()).length));
  /** Draws each of `list` at `by` times its size; answers what puts it back. A size set here is enlarged with the phone's text. */
  const enlarge = (list, by) => {
    // The spaces of the top line's two sides, and the dot, are as large as their label.
    const sides = list.filter((e) => e.matches('.link > .who-t, .ct > :not(.val)')).map((e) => [e.parentElement, by(e)]);
    const all = [...list.map((e) => [e, by(e)]), ...sides].map(([e, k]) => [e, e.getAttribute('style'), parseFloat(css(e).fontSize) * k]);
    for (const [e, , size] of all) e.style.setProperty('font-size', `${size / arg.scale}px`, 'important');
    return () => {
      for (const [e, style] of all) {
        e.style.removeProperty('font-size');
        if (style) e.style.cssText = style;
        else e.removeAttribute('style');
      }
    };
  };
  /** The plans that reach the dash on their line: less than 6 px between them. */
  const close = () => [...main.querySelectorAll('.m.lost')].filter((m) => {
    const [plan, dash] = [m.querySelector('.ev > :last-child'), m.querySelector('.rd > :first-child')];
    return plan && dash && rect(dash).y0 < rect(plan).y1 && rect(dash).x0 - rect(plan).x1 < 5.95;
  }).length;
  const sideways = () => {
    // Upright a lost measure's plan may go on into the column of its dash: close() is its limit.
    const over = [...main.querySelectorAll('*')].filter((x) => shown(x) && (lying || !x.matches('.no-lost .m.lost > .ev')) && !x.matches('input') && !x.dataset.clamp && wide(x)).length;
    return over + close() + (view.scrollWidth > W + 0.5 ? 1 : 0) + els.filter((e) => shown(e) && !e.matches('input')).reduce((n, e) => n + broken(e, letters(e)).length, 0);
  };
  /** Upright a gauge keeps at least half the width it has at 100 %, sideways 80 px. */
  const thin = () => (arg.was ? [...main.querySelectorAll(LIVE)].filter((g, i) => shown(g) && g.getBoundingClientRect().width < (lying ? 80 : arg.was.gauges[i] / 2) - EPS).length : 0);
  /** What has one size and is held as one: the keys' words, the effort's texts of one kind, a next row, the class time, the words over the countdown. */
  const KIN = ['.keys', '.effort', '.next ~ .next', '.next', '.ct', '.gel-txt', '.cl .lbl'];
  /** The effort's labels and units have one step. */
  const word = (e) => (e.matches('.effort .lbl, .effort .u') ? 'word' : e.className);
  const alike = (e) => {
    const kin = e.matches('.gel-txt > .lbl') ? undefined : KIN.find((k) => e.closest(k));
    const same = (o) => KIN.find((k) => o.closest(k)) === kin && (kin === '.effort' ? word(o) === word(e) : !o.matches('.gel-txt > .lbl'));
    return kin ? els.filter((o) => shown(o) && same(o)) : [e];
  };
  const cramped = () => [...main.querySelectorAll('.keys .kl')].filter((w) => { const k = w.closest('.key'); return w.offsetHeight > k.clientHeight || wide(w) || w.offsetWidth > k.clientWidth; }).length;
  const tooWide = (e, by) => {
    const [side, seen, few, tight] = [sideways(), seenNow(), thin(), cramped()];
    const back = enlarge(alike(e), () => by);
    const found = sideways() > side || seenNow().some((n, i) => n < seen[i]) || thin() > few || cramped() > tight;
    back();
    return found;
  };
  // The class code field (issue #1375) is held only as far as its field needs: at 1.07 times the drawn
  // size eight of the widest letters are wider than the room inside it. That room is the input's
  // `clientWidth`, which has no padding in it here. The 0.07 is what rider.css leaves beside the code
  // (at most 6.7 %). `size` is the size drawn then.
  const codeTooWide = (e, size) => {
    const s = css(e);
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = `${s.fontWeight} ${size}px ${s.fontFamily}`;
    pen.letterSpacing = `${(parseFloat(s.letterSpacing) / parseFloat(s.fontSize)) * size}px`;
    return pen.measureText('WWWW-WWWW').width > e.clientWidth;
  };
  const texts = [];
  for (const e of els) {
    const size = parseFloat(css(e).fontSize);
    texts.push({ e, key: keys.get(e), group: groupOf(e), side: sideOf(e), size, shown: shown(e), word: word(e) === 'word', seen: read.get(e).filter((l) => l.seen && l.c.trim()).length, full: false });
  }
  const ordinary = (t) => before.get(t.key) ?? t.size;
  const levels = [...new Set([...arg.steps, arg.scale])].filter((s) => s <= arg.scale).sort((a, b) => a - b);
  const above = (t) => levels.find((s) => s > t.size / ordinary(t) + 0.02);
  const restore = [];
  // The digits that change without a new fit, at their widest.
  for (const e of main.querySelectorAll('.rd .n')) for (const n of e.childNodes) {
    const was = n.data;
    n.data = was.replace(/\d/g, '0');
    restore.push(() => (n.data = was));
  }
  for (const t of texts) {
    t.step = above(t);
    if (t.shown && !t.e.matches('input') && t.step !== undefined) t.full = tooWide(t.e, (t.step * ordinary(t)) / t.size);
    if (t.shown && t.e.id === 'rider-code' && t.step !== undefined) t.full = codeTooWide(t.e, 1.07 * t.size);
  }

  // Room: a group one step larger, or a part that was left out put back, that everything still fits with.
  const room = [];
  if (main.classList.contains('run')) {
    const effort = main.querySelector('.effort');
    const places = () => [...main.querySelectorAll('.key')].map((k) => { const r = rect(k); return `${Math.round(r.x0)} ${Math.round(r.y0)}`; }).join();
    const at = places();
    /** The room a name's box has for its letters, taken back by a negative margin, is none of its height. */
    const air = (c, side) => Math.max(0, -parseFloat(css(c)[side]) || 0);
    const over = () => main.scrollHeight > main.clientHeight || view.scrollHeight > H || (!!effort && effort.scrollHeight > effort.clientHeight) || places() !== at || sideways() > 0 || (lying && thin() > 0)
      || (plateAir !== null && rect(under).y0 - rect(plate).y1 < 7.5)
      || [...main.children].some((p) => shown(p) && p.getAttribute('aria-hidden') !== 'true' && [...p.querySelectorAll('*')].some((c) => shown(c) && css(c).display !== 'inline' && (rect(c).y0 + air(c, 'marginTop') < rect(p).y0 - 0.5 || rect(c).y1 - air(c, 'marginBottom') > rect(p).y1 + 0.5)));
    const ORDER = ['hint', 'detail', 'more', 'gauge', 'label', 'rest', 'effort'];
    const level = (g, side) => { const free = texts.filter((t) => t.group === g && t.side === side && t.shown && !(t.full && t.alone !== false)); return free.length ? Math.min(...free.map((t) => t.size / ordinary(t))) : Infinity; };
    const gone = (sel) => [...main.querySelectorAll(sel)].filter((e) => css(e).display === 'none');
    // With no plate the next rows are under the effort block sideways, in its column.
    const goneOn = (side, sel) => gone(sel).some((e) => (lying && !plate) || sideOf(e) === side);
    const hint = main.querySelector('.hint');
    /** Draws every text of these groups at its size at 100 %. */
    const small = (groups) => {
      const list = texts.filter((t) => groups.includes(t.group) && t.shown);
      const by = new Map(list.map((t) => [t.e, ordinary(t) / t.size]));
      return enlarge(list.map((t) => t.e), (e) => by.get(e));
    };
    // A value too wide only beside a larger label or unit is held for them, not by itself: they are no larger than it.
    const labels = small(['label']);
    for (const t of texts) if (t.group === 'effort' && t.full && t.step !== undefined) t.alone = tooWide(t.e, (t.step * ordinary(t)) / t.size);
    labels();
    if (!over()) {
      for (const [g, sel, display] of [['hint', '.hint', 'block'], ['detail', '.dt', 'block'], ['gauge', LIVE, 'block'], ['more', '.next ~ .next', 'flex']]) {
        const out = gone(sel);
        if (!out.length) continue;
        // A gauge goes after the further next rows: without them it may have no room either.
        const rows = g === 'gauge' ? [...main.querySelectorAll('.next ~ .next, .gap')].map((e) => [e, e.getAttribute('style')]) : [];
        for (const [e] of rows) e.style.setProperty('display', 'none', 'important');
        const back = (g === 'gauge' ? out : [out[0], ...(g === 'more' ? [out[0].previousElementSibling] : [])]);
        for (const e of back) e.style.setProperty('display', e.matches('.gap') ? 'block' : display, 'important');
        if (!over()) room.push(`the ${g} is left out and has room`);
        else if (arg.was && g === 'more' && hint && shown(hint)) {
          // A hint goes before a next row.
          const labels = small(['label']);
          hint.style.setProperty('display', 'none', 'important');
          if (!over()) room.push('a next row is left out for the hint');
          hint.removeAttribute('style');
          labels();
        }
        for (const e of back) e.removeAttribute('style');
        for (const [e, style] of rows) {
          if (style) e.setAttribute('style', style);
          else e.removeAttribute('style');
        }
      }
      for (const side of sides) for (const [i, g] of ORDER.entries()) {
        const list = texts.filter((t) => t.group === g && t.side === side && t.shown && !t.full && t.step !== undefined);
        if (!list.length) continue;
        const step = Math.min(...list.map((t) => t.step));
        // No further than a group that is held after it, and not while a later part is left out.
        if (ORDER.slice(i + 1).some((l) => level(l, side) < step - 0.02)) continue;
        if (step > 1 && ((i <= 2 && goneOn(side, '.next ~ .next')) || (i <= 3 && goneOn(side, LIVE)) || (i <= 1 && goneOn(side, '.dt')))) continue;
        const by = new Map(list.map((t) => [t.e, (step * ordinary(t)) / t.size]));
        const back = enlarge([...by.keys()], (e) => by.get(e));
        if (!over()) room.push(`the ${g} is held (${name(list[0].e)}) and has room for ${step}`);
        else if (g === 'rest') {
          // The zone, the countdown and a heading give way to no label, hint or further row.
          const others = small(['label']);
          const parts = [...main.querySelectorAll('.hint, .dt:not(.last), .next ~ .next, .gap')].map((e) => [e, e.getAttribute('style')]);
          for (const [e] of parts) e.style.setProperty('display', 'none', 'important');
          if (!over()) room.push(`the ${g} is held (${name(list[0].e)}) for a text that gives way before it, and has room for ${step}`);
          for (const [e, style] of parts) {
            if (style) e.setAttribute('style', style);
            else e.removeAttribute('style');
          }
          others();
        }
        back();
      }
    }
  }
  for (const r of restore) r();

  /** The squares and dots drawn before a text, by the words they stand before: how wide each is. */
  const marks = [...main.querySelectorAll('.h, .st, .link, .err-line, .work')].filter(shown).map((e) => [e.textContent.trim(), parseFloat(getComputedStyle(e, '::before').width)]).filter(([, w]) => w > 0);
  /** How far the countdown's digits are below the white plate over them. */
  const pill = main.querySelector('.cl .pill');
  const digits = main.querySelector('.count');
  const air = pill && digits ? Math.min(...lines.get(digits).map((l) => l.y0)) - rect(pill).y1 : null;

  return {
    texts: texts.map(({ key, group, side, size, shown: is, word: w, seen, full }) => ({ key, group, side, size, shown: is, word: w, seen, full })),
    gauges: [...main.querySelectorAll(LIVE)].map((g) => g.getBoundingClientRect().width),
    keys: [...main.querySelectorAll('.keys .key')].map((k) => { const r = k.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10); }),
    marks,
    air,
    problems,
    room,
  };
}
