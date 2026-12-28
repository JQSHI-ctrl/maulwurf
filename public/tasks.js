'use strict';
// The mini games. Each one fills `box` and calls finish() once when solved.
// box leaves the page when the task is closed, which ends all timers.
const ICONS = { mix: '🎲', numbers: '🔢', wires: '🔌', card: '💳', download: '📡', rocks: '☄️', trash: '🗑️', calibrate: '🎯', simon: '🚦', wipe: '🧽', switches: '💡', slider: '🎚️', memory: '🧠', hold: '✋', pairs: '🧦', math: '➗', plants: '🪴', maze: '🧩', colors: '🎨', screws: '🔩', odd: '👀', order: '📚', sprint: '⏱️', cams: '📹', vitals: '❤️', radar: '🗺️', meet: '🚩', custom: '🏠', safe: '🔐', laser: '🪞', pipes: '🚰', radio: '📻', suitcase: '🧳', shadows: '👤', mosquito: '🦟', lockpick: '🗝️', tower: '🧱', clock: '🕰️', scale: '⚖️' };

const GAMES = (() => {
  const random = (n) => Math.floor(Math.random() * n);
  const mixed = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
  const div = (cls, ...children) => el('div', { className: cls }, ...children);
  // Runs while the task is open; return false to stop.
  const loop = (box, ms, step) => {
    const id = setInterval(() => { if (!box.isConnected || step() === false) clearInterval(id); }, ms);
  };
  const how = (key, vars) => el('p', { className: 'how' }, t(`how_${key}`, vars));

  return {
    wires(box, { finish }) {
      const colours = ['#ff4d5e', '#3ea6ff', '#ffd23f', '#d16bff'];
      const right = mixed(colours);
      const y = (i) => 40 + i * 62;
      const area = svg('svg', { viewBox: '0 0 300 270', class: 'play board' });
      const live = svg('line', { 'stroke-width': 12, 'stroke-linecap': 'round', visibility: 'hidden' });
      colours.forEach((c, i) => area.append(svg('rect', { x: 0, y: y(i) - 9, width: 34, height: 18, fill: c }), svg('circle', { cx: 40, cy: y(i), r: 15, fill: c, stroke: '#fff', 'stroke-width': 3 })));
      right.forEach((c, i) => area.append(svg('rect', { x: 266, y: y(i) - 9, width: 34, height: 18, fill: c }), svg('circle', { cx: 260, cy: y(i), r: 15, fill: c, stroke: '#fff', 'stroke-width': 3 })));
      area.append(live);
      const at = (e) => { const b = area.getBoundingClientRect(); return { x: ((e.clientX - b.left) / b.width) * 300, y: ((e.clientY - b.top) / b.height) * 270 }; };
      const solved = new Set();
      let from = null;
      area.onpointerdown = (e) => {
        const p = at(e);
        const i = colours.findIndex((c, k) => !solved.has(c) && Math.hypot(p.x - 40, p.y - y(k)) < 32);
        if (i < 0) return;
        from = colours[i];
        area.setPointerCapture(e.pointerId);
        for (const [k, v] of Object.entries({ x1: 40, y1: y(i), x2: p.x, y2: p.y, stroke: from, visibility: 'visible' })) live.setAttribute(k, v);
      };
      area.onpointermove = (e) => { if (!from) return; const p = at(e); live.setAttribute('x2', p.x); live.setAttribute('y2', p.y); };
      area.onpointerup = area.onpointercancel = (e) => {
        if (!from) return;
        const p = at(e);
        const k = right.indexOf(from);
        if (Math.hypot(p.x - 260, p.y - y(k)) < 34) {
          solved.add(from);
          area.insertBefore(svg('line', { x1: 40, y1: y(colours.indexOf(from)), x2: 260, y2: y(k), stroke: from, 'stroke-width': 12, 'stroke-linecap': 'round' }), live);
          beep(660);
          if (solved.size === colours.length) finish();
        }
        from = null;
        live.setAttribute('visibility', 'hidden');
      };
      box.append(how('wires'), area);
    },

    card(box, { finish }) {
      const card = div('swipe-card', '💳');
      const track = div('play swipe', card);
      const info = el('p', { className: 'how' }, '⬅️ ➡️');
      let start = null;
      card.onpointerdown = (e) => { start = { x: e.clientX, time: Date.now() }; card.setPointerCapture(e.pointerId); };
      const move = (e) => Math.max(0, Math.min(e.clientX - start.x, track.clientWidth - card.offsetWidth));
      card.onpointermove = (e) => { if (start) card.style.transform = `translateX(${move(e)}px)`; };
      card.onpointerup = card.onpointercancel = (e) => {
        if (!start) return;
        const full = move(e) >= track.clientWidth - card.offsetWidth - 8;
        const took = Date.now() - start.time;
        start = null;
        if (full && took >= 500 && took <= 1400) { info.textContent = '✅'; finish(); return; }
        card.style.transform = '';
        info.textContent = t(!full ? 'card_far' : took < 500 ? 'card_fast' : 'card_slow');
        beep(160);
      };
      box.append(how('card'), track, info);
    },

    download(box, { finish }) {
      const bar = el('progress', { max: 100, value: 0 });
      const label = el('h2', {}, '0 %');
      const button = el('button', { className: 'primary', textContent: t('download') });
      let phase = 0;
      button.onclick = () => {
        button.disabled = true;
        let value = 0;
        loop(box, 100, () => {
          value += phase ? 2 : 1.2;
          bar.value = value;
          label.textContent = `${Math.min(100, Math.round(value))} %`;
          if (value < 100) return true;
          beep(880);
          if (phase++) finish();
          else { button.disabled = false; button.textContent = t('upload'); bar.value = 0; label.textContent = '0 %'; }
          return false;
        });
      };
      box.append(how('download'), div('files', '📱 ··· 📁 ··· 💻'), label, bar, button);
    },

    rocks(box, { finish }) {
      const sky = div('play sky');
      const score = el('h2', {}, '0 / 10');
      let hits = 0, tick = 0;
      const rocks = new Set();
      loop(box, 40, () => {
        if (tick++ % 14 === 0 && rocks.size < 5) {
          const node = el('button', { className: 'rock', textContent: '🪨' });
          const rock = { node, x: random(80), y: -12, dx: random(9) / 10 - 0.4, dy: 0.7 + random(8) / 10 };
          node.onpointerdown = () => {
            if (!rocks.delete(rock)) return;
            node.textContent = '💥';
            setTimeout(() => node.remove(), 200);
            beep(220 + hits * 40);
            score.textContent = `${++hits} / 10`;
            if (hits === 10) finish();
          };
          rocks.add(rock);
          sky.append(node);
        }
        for (const r of rocks) {
          r.x += r.dx; r.y += r.dy;
          r.node.style.left = `${r.x}%`;
          r.node.style.top = `${r.y}%`;
          if (r.y > 100) { rocks.delete(r); r.node.remove(); }
        }
        return hits < 10;
      });
      box.append(how('rocks'), score, sky);
    },

    trash(box, { finish }) {
      const bin = div('bin', ...mixed(['🍌', '🥫', '📰', '🍕', '🦴', '🧦', '🍎', '📦']).map((x) => el('span', {}, x)));
      const lever = el('button', { className: 'lever', textContent: t('lever') });
      const bar = el('progress', { max: 30, value: 0 });
      let held = false, value = 0;
      const release = () => { held = false; lever.classList.remove('primary'); bin.classList.remove('open'); };
      lever.onpointerdown = () => { held = true; lever.classList.add('primary'); bin.classList.add('open'); beep(120); };
      lever.onpointerup = lever.onpointerleave = lever.onpointercancel = release;
      lever.oncontextmenu = (e) => e.preventDefault();
      loop(box, 100, () => {
        value = held ? value + 1 : 0;
        bar.value = value;
        if (value < 30) return true;
        finish();
        return false;
      });
      box.append(how('trash'), bin, bar, lever);
    },

    calibrate(box, { finish }) {
      const needle = div('needle');
      const dial = div('dial', div('zone'), needle);
      const score = el('h2', {}, '0 / 3');
      let angle = 90, speed = 5, hits = 0;
      loop(box, 30, () => { angle = (angle + speed) % 360; needle.style.transform = `rotate(${angle}deg)`; return hits < 3; });
      box.append(how('calibrate'), dial, score, el('button', { className: 'primary stop', textContent: 'STOP', onpointerdown: () => {
        if (hits >= 3) return;
        if (angle < 28 || angle > 332) { hits++; speed += 2; beep(520 + hits * 120); } else { hits = 0; speed = 5; beep(150); }
        score.textContent = `${hits} / 3`;
        if (hits === 3) finish();
      } }));
    },

    simon(box, { finish }) {
      const pads = ['#ff4d5e', '#3ea6ff', '#ffd23f', '#43d69b'].map((c, i) => el('button', { style: `--c:${c}`, onpointerdown: () => press(i) }));
      const score = el('h2', {}, '1 / 4');
      const order = [];
      let at = 0, showing = true;
      const flash = (i) => { pads[i].classList.add('lit'); beep(300 + i * 140); setTimeout(() => pads[i].classList.remove('lit'), 300); };
      const show = () => {
        showing = true;
        order.forEach((i, k) => setTimeout(() => box.isConnected && flash(i), 700 + k * 500));
        setTimeout(() => { showing = false; at = 0; }, 700 + order.length * 500);
      };
      const next = () => { order.push(random(4)); score.textContent = `${order.length} / 4`; show(); };
      function press(i) {
        if (showing) return;
        flash(i);
        if (i !== order[at]) { beep(120); order.length = 0; showing = true; setTimeout(next, 500); return; }
        if (++at < order.length) return;
        showing = true;
        if (order.length === 4) finish(); else setTimeout(next, 500);
      }
      box.append(how('simon'), score, div('simon play', ...pads));
      next();
    },

    wipe(box, { finish }) {
      const cells = Array.from({ length: 36 }, () => el('i', { textContent: ['🟤', '💨', '🕸️'][random(3)] }));
      const pane = div('play wipe', ...cells);
      let left = cells.length, down = false;
      const clean = (e) => {
        const c = document.elementFromPoint(e.clientX, e.clientY);
        if (!down || !cells.includes(c) || c.classList.contains('clean')) return;
        c.classList.add('clean');
        if (--left % 6 === 0) beep(700 - left * 8);
        if (!left) finish();
      };
      pane.onpointerdown = (e) => { down = true; pane.setPointerCapture(e.pointerId); clean(e); };
      pane.onpointermove = clean;
      pane.onpointerup = pane.onpointercancel = () => { down = false; };
      box.append(how('wipe'), pane);
    },

    switches(box, { finish }) {
      const on = [true, true, true, true, true];
      const flip = (i) => { for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < 5) on[k] = !on[k]; };
      // Built backwards from the solution, so it can always be solved.
      for (const i of mixed([0, 1, 2, 3, 4]).slice(0, 2 + random(2))) flip(i);
      if (on.every(Boolean)) flip(2);
      const lamps = on.map(() => div('lamp', '💡'));
      const paint = () => lamps.forEach((l, i) => l.classList.toggle('off', !on[i]));
      let solved = false;
      const buttons = on.map((_, i) => el('button', { textContent: i + 1, onclick: () => {
        if (solved) return;
        flip(i); paint(); beep(400);
        if (on.every(Boolean)) { solved = true; finish(); }
      } }));
      paint();
      box.append(how('switches'), div('five', ...lamps), div('five', ...buttons));
    },

    numbers(box, { finish }) {
      let next = 1;
      box.append(how('numbers'), div('pad', ...mixed([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).map((n) =>
        el('button', { textContent: n, onpointerdown: (e) => {
          if (n !== next) { beep(150); return; }
          e.target.disabled = true;
          beep(300 + n * 40);
          if (next++ === 12) finish();
        } }))));
    },

    slider(box, { finish }) {
      const goals = [10 + random(81), 10 + random(81), 10 + random(81)];
      const rows = goals.map((goal) => {
        const value = el('b', {}, '0');
        const range = el('input', { type: 'range', min: 0, max: 100, value: 0 });
        range.oninput = () => {
          value.textContent = range.value;
          row.classList.toggle('ok', Math.abs(range.value - goal) <= 2);
          if (rows.every((r) => r.classList.contains('ok'))) { rows.forEach((r) => { r.querySelector('input').disabled = true; }); finish(); }
        };
        const row = div('channel', el('span', {}, `🎯 ${goal}`), range, value);
        return row;
      });
      box.append(how('slider'), ...rows);
    },

    memory(box, { finish }) {
      const code = String(10000 + random(90000));
      box.append(how('memory'), el('h1', {}, code));
      setTimeout(() => {
        if (!box.isConnected) return;
        let done = false;
        const input = el('input', { inputMode: 'numeric', maxLength: 5, oninput: () => { if (input.value === code && !done) { done = true; finish(); } } });
        box.replaceChildren(how('memory2'), input);
      }, 3000);
    },

    hold(box, { finish }) {
      let timer = null;
      const stop = () => { clearTimeout(timer); b.classList.remove('charging'); };
      const b = el('button', { className: 'hold', textContent: t('hold'), oncontextmenu: (e) => e.preventDefault(),
        onpointerdown: () => { b.classList.add('charging'); beep(200); timer = setTimeout(() => { if (box.isConnected) finish(); }, 6000); },
        onpointerup: stop, onpointerleave: stop, onpointercancel: stop });
      box.append(how('hold'), b);
    },

    pairs(box, { finish }) {
      const faces = ['🧦', '👕', '🧢', '🧤', '🩳', '👟'];
      let open = [], found = 0;
      const cards = mixed([...faces, ...faces]).map((f) => el('button', { textContent: '❔', onclick: (e) => {
        const b = e.currentTarget;
        if (open.length === 2 || open.some((o) => o.b === b) || b.disabled) return;
        b.textContent = f;
        open.push({ b, f });
        if (open.length < 2) return;
        const [x, y] = open;
        if (x.f === y.f) {
          x.b.disabled = y.b.disabled = true;
          open = [];
          beep(520 + found * 80);
          if (++found === faces.length) finish();
        } else setTimeout(() => { x.b.textContent = y.b.textContent = '❔'; open = []; }, 700);
      } }));
      box.append(how('pairs'), div('pad', ...cards));
    },

    math(box, { finish }) {
      const question = el('h1');
      const input = el('input', { inputMode: 'numeric', maxLength: 3 });
      let result = 0, right = 0;
      const next = () => {
        const a = 6 + random(20), b = 3 + random(12), minus = random(2);
        result = minus ? a : a + b;
        question.textContent = minus ? `${a + b} − ${b} = ?` : `${a} + ${b} = ?`;
        input.value = '';
      };
      input.oninput = () => {
        if (input.value !== String(result)) return;
        beep(600 + right * 150);
        if (++right === 3) finish(); else next();
      };
      next();
      box.append(how('math'), question, input);
    },

    plants(box, { finish }) {
      let done = 0;
      const pots = [0, 1, 2].map(() => {
        const water = el('i');
        const pot = el('button', { className: 'pot', oncontextmenu: (e) => e.preventDefault() }, water, el('span', {}, '🪴'));
        let level = 0, pouring = false, ok = false;
        const stop = () => {
          if (!pouring) return;
          pouring = false;
          if (level >= 62 && level <= 85) { ok = true; pot.classList.add('ok'); beep(700); if (++done === 3) finish(); }
          else { level = 0; water.style.height = '0'; beep(150); }
        };
        pot.onpointerdown = () => { if (!ok) pouring = true; };
        pot.onpointerup = pot.onpointerleave = pot.onpointercancel = stop;
        loop(box, 40, () => {
          if (pouring) { level = Math.min(100, level + 1.6); water.style.height = `${level}%`; }
          return !ok;
        });
        return pot;
      });
      box.append(how('plants'), div('pots play', ...pots));
    },

    maze(box, { finish }) {
      // Three walls, each with one gap at a random place.
      const walls = [70, 140, 210].map((y) => ({ y, gap: 20 + random(200) }));
      const area = svg('svg', { viewBox: '0 0 300 280', class: 'play board' });
      for (const w of walls) {
        area.append(svg('rect', { x: 0, y: w.y - 6, width: w.gap, height: 12, fill: '#8b93ff' }),
          svg('rect', { x: w.gap + 60, y: w.y - 6, width: 300 - w.gap - 60, height: 12, fill: '#8b93ff' }));
      }
      const goal = svg('text', { x: 150, y: 265, 'text-anchor': 'middle', 'font-size': 30 }, '🏁');
      const dot = svg('circle', { cx: 150, cy: 25, r: 13, fill: '#ffc53d' });
      area.append(goal, dot);
      let dragging = false, x = 150, y = 25, solved = false;
      const move = (nx, ny) => { x = nx; y = ny; dot.setAttribute('cx', x); dot.setAttribute('cy', y); };
      const hits = (px, py) => walls.some((w) => Math.abs(py - w.y) < 17 && (px < w.gap + 11 || px > w.gap + 49));
      area.onpointerdown = (e) => { dragging = true; area.setPointerCapture(e.pointerId); };
      area.onpointerup = area.onpointercancel = () => { dragging = false; };
      area.onpointermove = (e) => {
        if (!dragging || solved) return;
        const b = area.getBoundingClientRect();
        const tx = Math.max(13, Math.min(287, ((e.clientX - b.left) / b.width) * 300));
        const ty = Math.max(13, Math.min(267, ((e.clientY - b.top) / b.height) * 280));
        // Walk there in small steps so a fast finger cannot jump through a wall.
        const steps = Math.ceil(Math.hypot(tx - x, ty - y) / 4) || 1;
        const dx = (tx - x) / steps, dy = (ty - y) / steps;
        for (let i = 0; i < steps; i++) {
          if (hits(x + dx, y + dy)) { dragging = false; move(150, 25); beep(130); return; }
          move(x + dx, y + dy);
        }
        if (y > 240 && Math.abs(x - 150) < 40) { solved = true; finish(); }
      };
      box.append(how('maze'), area);
    },

    colors(box, { finish }) {
      const inks = ['#ff4d5e', '#3ea6ff', '#ffd23f', '#43d69b'];
      const names = t('color_names').split(',');
      const word = el('h1', { className: 'word' });
      const score = el('h2', {}, '0 / 6');
      let ink = 0, right = 0;
      const next = () => {
        ink = random(4);
        word.textContent = names[(ink + 1 + random(3)) % 4];
        word.style.color = inks[ink];
      };
      const buttons = inks.map((c, i) => el('button', { style: `background:${c}`, onclick: () => {
        if (right === 6) return;
        if (i === ink) { right++; beep(400 + right * 90); } else { right = 0; beep(130); }
        score.textContent = `${right} / 6`;
        if (right === 6) finish(); else next();
      } }));
      next();
      box.append(how('colors'), word, score, div('swatches', ...buttons));
    },

    screws(box, { finish }) {
      let done = 0;
      const screws = [0, 1, 2].map(() => {
        const head = div('screw play', '➕');
        const bar = el('progress', { max: 720, value: 0 });
        let last = null, turned = 0, total = 0;
        const angle = (e) => { const b = head.getBoundingClientRect(); return (Math.atan2(e.clientY - b.y - b.height / 2, e.clientX - b.x - b.width / 2) * 180) / Math.PI; };
        head.onpointerdown = (e) => { last = angle(e); head.setPointerCapture(e.pointerId); };
        head.onpointerup = head.onpointercancel = () => { last = null; };
        head.onpointermove = (e) => {
          if (last === null || total >= 720) return;
          const a = angle(e);
          const step = ((a - last + 540) % 360) - 180;
          last = a;
          turned += step;
          head.style.transform = `rotate(${turned}deg)`;
          total += Math.max(0, step); // only clockwise tightens
          bar.value = total;
          if (total >= 720) { head.classList.add('ok'); beep(800); if (++done === 3) finish(); }
        };
        return div('screw-box', head, bar);
      });
      box.append(how('screws'), div('screws', ...screws));
    },

    odd(box, { finish }) {
      const sets = [['🍎', '🍅'], ['🐶', '🐺'], ['🌕', '🌝'], ['😀', '😃'], ['🕐', '🕑'], ['🌲', '🌳'], ['📕', '📗']];
      const grid = div('pad');
      const score = el('h2', {}, '0 / 5');
      let right = 0;
      const next = () => {
        const [common, other] = sets[random(sets.length)];
        const at = random(16);
        grid.replaceChildren(...Array.from({ length: 16 }, (_, i) => el('button', { textContent: i === at ? other : common, onclick: () => {
          if (right === 5) return;
          if (i !== at) { beep(130); right = 0; } else { right++; beep(400 + right * 100); }
          score.textContent = `${right} / 5`;
          if (right === 5) finish(); else next();
        } })));
      };
      next();
      box.append(how('odd'), score, grid);
    },

    order(box, { finish }) {
      const sizes = mixed([1, 2, 3, 4, 5, 6, 7]);
      const colours = ['#ff4d5e', '#3ea6ff', '#ffd23f', '#43d69b', '#d16bff', '#ff9d3f', '#7fe0ff'];
      let next = 1;
      box.append(how('order'), div('shelf', ...sizes.map((n) => el('button', { style: `height:${50 + n * 20}px;background:${colours[n - 1]}`, onclick: (e) => {
        if (n !== next) { beep(130); return; }
        e.currentTarget.classList.add('gone');
        beep(350 + n * 60);
        if (next++ === 7) finish();
      } }))));
    },

    safe(box, { finish }) {
      const value = el('h1', {}, '0');
      const range = el('input', { type: 'range', min: 0, max: 30, value: 0, className: 'wide' });
      const lamps = [0, 1, 2].map(() => el('span', {}, '⚪'));
      let found = 0, secret = 3 + random(27), timer = null;
      range.oninput = () => {
        clearTimeout(timer);
        value.textContent = range.value;
        const hit = Number(range.value) === secret;
        value.classList.toggle('hit', hit);
        if (!hit) { beep(90, 25); return; }
        beep(1200, 60); navigator.vibrate?.(60);
        // Staying on the number for a moment locks it in.
        timer = setTimeout(() => {
          if (!box.isConnected) return;
          lamps[found].textContent = '🟢';
          value.classList.remove('hit');
          beep(700, 200);
          if (++found === 3) { range.disabled = true; finish(); return; }
          let next;
          do { next = random(31); } while (Math.abs(next - secret) < 6);
          secret = next;
        }, 700);
      };
      box.append(how('safe'), div('files', ...lamps), value, range);
    },

    laser(box, { finish }) {
      const rows = mixed([0, 1, 2, 3, 4]);
      const [a, b, c] = rows;
      // The beam must go: along row a, over to row b at column 1, over to row c at column 3.
      const solution = { [`1,${a}`]: b > a ? '\\' : '/', [`1,${b}`]: b > a ? '\\' : '/', [`3,${b}`]: c > b ? '\\' : '/', [`3,${c}`]: c > b ? '\\' : '/' };
      const mirrors = new Map(Object.keys(solution).map((k) => [k, random(2) ? '/' : '\\']));
      const first = `1,${a}`;
      mirrors.set(first, solution[first] === '/' ? '\\' : '/');
      for (const k of mixed(['0,' + rows[3], '2,' + rows[4], '4,' + rows[3], '2,' + rows[3]]).slice(0, 2)) mirrors.set(k, random(2) ? '/' : '\\');
      const area = svg('svg', { viewBox: '-20 0 300 250', class: 'play board' });
      let solved = false;
      const paint = () => {
        let x = -1, y = a, dx = 1, dy = 0;
        const points = [`-20,${a * 50 + 25}`];
        for (let steps = 0; steps < 40; steps++) {
          x += dx; y += dy;
          if (x < 0 || x > 4 || y < 0 || y > 4) break;
          points.push(`${x * 50 + 25},${y * 50 + 25}`);
          const m = mirrors.get(`${x},${y}`);
          if (m === '/') [dx, dy] = [-dy, -dx];
          else if (m === '\\') [dx, dy] = [dy, dx];
        }
        points.push(`${x * 50 + 25},${y * 50 + 25}`);
        const won = x > 4 && y === c;
        area.replaceChildren(
          svg('text', { x: 268, y: c * 50 + 35, 'font-size': 28, 'text-anchor': 'middle' }, won ? '💥' : '🎯'),
          svg('polyline', { points: points.join(' '), fill: 'none', stroke: won ? '#43d69b' : '#ff4d5e', 'stroke-width': 5 }),
          ...[...mirrors].map(([k, m]) => {
            const [mx, my] = k.split(',').map(Number);
            const g = svg('g', { 'data-mirror': k });
            g.append(svg('rect', { x: mx * 50 + 3, y: my * 50 + 3, width: 44, height: 44, rx: 8, fill: '#ffffff18' }),
              svg('line', { x1: mx * 50 + 10, x2: mx * 50 + 40, y1: my * 50 + (m === '/' ? 40 : 10), y2: my * 50 + (m === '/' ? 10 : 40), stroke: '#bfe9ff', 'stroke-width': 7, 'stroke-linecap': 'round' }));
            g.onpointerdown = () => { if (solved) return; mirrors.set(k, m === '/' ? '\\' : '/'); beep(500); paint(); };
            return g;
          }));
        if (won && !solved) { solved = true; finish(); }
      };
      paint();
      box.append(how('laser'), area);
    },

    pipes(box, { finish }) {
      // A way from the top left to the bottom right, only going right or down.
      const moves = mixed([1, 1, 1, 2, 2, 2]); // 1 = east, 2 = south
      const need = new Map();
      let x = 0, y = 0, from = 3;
      for (const move of [...moves, 1]) {
        need.set(y * 4 + x, [from, move]);
        from = (move + 2) % 4;
        if (move === 1) x++; else y++;
      }
      const tiles = Array.from({ length: 16 }, (_, i) => {
        const sides = need.get(i) ?? (random(2) ? [0, 2] : [0, 1]);
        return { sides, turn: random(4) };
      });
      const open = (i) => tiles[i].sides.map((s) => (s + tiles[i].turn) % 4);
      const water = () => {
        const wet = new Set();
        let i = 0, side = 3;
        while (i !== null && !wet.has(i) && open(i).includes(side)) {
          wet.add(i);
          const out = open(i).find((s) => s !== side);
          const col = i % 4 + [0, 1, 0, -1][out], row = Math.floor(i / 4) + [-1, 0, 1, 0][out];
          if (i === 15 && out === 1) return { wet, done: true };
          i = col >= 0 && col < 4 && row >= 0 && row < 4 ? row * 4 + col : null;
          side = (out + 2) % 4;
        }
        return { wet, done: false };
      };
      while (water().done) tiles[0].turn = (tiles[0].turn + 1) % 4;
      let solved = false;
      const buttons = tiles.map((tile, i) => el('button', { onclick: () => {
        if (solved) return;
        tile.turn = (tile.turn + 1) % 4; beep(350); paint();
      } }));
      const paint = () => {
        const { wet, done } = water();
        buttons.forEach((b, i) => {
          const pic = svg('svg', { viewBox: '0 0 40 40' });
          for (const s of open(i)) pic.append(svg('line', { x1: 20, y1: 20, x2: [20, 40, 20, 0][s], y2: [0, 20, 40, 20][s], stroke: wet.has(i) ? '#3ea6ff' : '#8b90b8', 'stroke-width': 11 }));
          pic.append(svg('circle', { cx: 20, cy: 20, r: 5.5, fill: wet.has(i) ? '#3ea6ff' : '#8b90b8' }));
          b.replaceChildren(pic);
        });
        if (done && !solved) { solved = true; finish(); }
      };
      paint();
      box.append(how('pipes'), div('files', '🚰 ⬇️'), div('tiles', ...buttons), div('files', '⬇️ 🪣'));
    },

    radio(box, { finish }) {
      const goal = 890 + random(180);
      const range = el('input', { type: 'range', min: 880, max: 1080, value: goal > 980 ? 890 : 1070, className: 'wide' });
      const value = el('h2');
      const wave = svg('polyline', { fill: 'none', stroke: '#43d69b', 'stroke-width': 3 });
      const screen = svg('svg', { viewBox: '0 0 300 100', class: 'board' });
      screen.append(wave);
      let clear = 0, phase = 0, solved = false;
      loop(box, 80, () => {
        const off = Math.abs(range.value - goal);
        const noise = Math.min(1, off / 40);
        phase += 0.5;
        wave.setAttribute('points', Array.from({ length: 61 }, (_, i) => `${i * 5},${50 + (1 - noise) * 30 * Math.sin(i / 4 + phase) + noise * (random(70) - 35)}`).join(' '));
        wave.setAttribute('stroke', off <= 3 ? '#43d69b' : '#a9aee0');
        value.textContent = `${(range.value / 10).toFixed(1)} MHz`;
        clear = off <= 3 ? clear + 1 : 0;
        if (clear === 1) beep(880, 150);
        if (clear < 15) return true;
        solved = range.disabled = true;
        finish();
        return !solved;
      });
      box.append(how('radio'), screen, value, range);
    },

    suitcase(box, { finish }) {
      // Ways to cut the 4 x 4 case into pieces; each letter is one piece.
      const cuts = ['aabbaccbdccedfee', 'aaabcdabcddbceee', 'abbbabccadecddee', 'aabcaabcddbcdeee', 'aaaabbcdbecdeecd'];
      const cut = cuts[random(cuts.length)];
      const pieces = [...new Set(cut)].map((letter, n) => {
        const cells = [...cut].flatMap((ch, i) => (ch === letter ? [[i % 4, Math.floor(i / 4)]] : []));
        const x0 = Math.min(...cells.map((c) => c[0])), y0 = Math.min(...cells.map((c) => c[1]));
        return { letter, colour: ['#ff4d5e', '#3ea6ff', '#ffd23f', '#43d69b', '#d16bff', '#ff9d3f'][n], cells: cells.map(([x, y]) => [x - x0, y - y0]), at: null };
      });
      let held = null, solved = false;
      const grid = div('case');
      const tray = div('tray');
      const covers = (p, x, y) => p.at && p.cells.some(([cx, cy]) => p.at[0] + cx === x && p.at[1] + cy === y);
      const fits = (p, ax, ay) => p.cells.every(([cx, cy]) => ax + cx < 4 && ay + cy < 4 && !pieces.some((o) => o !== p && covers(o, ax + cx, ay + cy)));
      const tap = (x, y) => {
        if (solved) return;
        const there = pieces.find((p) => covers(p, x, y));
        if (there) { there.at = null; held = there; }
        else if (held) {
          // Any of the piece's blocks may be the one that lands on the tapped square.
          const spot = held.cells.map(([cx, cy]) => [x - cx, y - cy]).find(([ax, ay]) => ax >= 0 && ay >= 0 && fits(held, ax, ay));
          if (!spot) { beep(150); return; }
          held.at = spot; held = null; beep(500);
        }
        paint();
      };
      const paint = () => {
        grid.replaceChildren(...Array.from({ length: 16 }, (_, i) => {
          const p = pieces.find((q) => covers(q, i % 4, Math.floor(i / 4)));
          return el('button', { style: p ? `background:${p.colour}` : '', onclick: () => tap(i % 4, Math.floor(i / 4)) });
        }));
        tray.replaceChildren(...pieces.filter((p) => !p.at).map((p) => {
          const mini = svg('svg', { viewBox: '0 0 4 4' });
          for (const [x, y] of p.cells) mini.append(svg('rect', { x, y, width: 0.92, height: 0.92, fill: p.colour }));
          const b = el('button', { className: p === held ? 'on' : '', onclick: () => { held = p; paint(); } });
          b.dataset.piece = p.letter;
          b.append(mini);
          return b;
        }));
        if (!solved && pieces.every((p) => p.at)) { solved = true; finish(); }
      };
      paint();
      box.append(how('suitcase'), grid, tray);
    },

    shadows(box, { finish }) {
      const set = mixed(['🐈', '🐕', '🐇', '🦆', '🐢', '🐘', '🦒', '🐟', '🦀', '🦋']).slice(0, 5);
      let picked = null, found = 0;
      const items = set.map((f) => el('button', { textContent: f, onclick: (e) => {
        items.forEach((i) => i.classList.remove('on'));
        e.currentTarget.classList.add('on');
        picked = { f, b: e.currentTarget };
      } }));
      const shades = mixed(set).map((f) => {
        const b = el('button', { onclick: () => {
          if (!picked) return;
          if (picked.f !== f) { beep(150); return; }
          b.disabled = picked.b.disabled = true;
          picked.b.classList.remove('on');
          b.classList.add('lit');
          picked = null;
          beep(500 + found * 100);
          if (++found === set.length) finish();
        } }, el('span', { className: 'shade' }, f));
        b.dataset.shade = f;
        return b;
      });
      box.append(how('shadows'), div('five', ...items), div('five', ...shades));
    },

    mosquito(box, { finish }) {
      const bug = div('bug', '🦟');
      const arena = div('play arena', bug);
      const score = el('h2', {}, '0 / 3');
      let x = 50, y = 50, caught = 0, wait = 0, first = null;
      const fly = () => { x = 8 + random(84); y = 8 + random(84); bug.style.left = `${x}%`; bug.style.top = `${y}%`; };
      loop(box, 100, () => {
        if (++wait >= 14) { wait = 0; fly(); }
        return caught < 3;
      });
      const near = (e) => {
        const r = bug.getBoundingClientRect();
        return Math.hypot(e.clientX - r.x - r.width / 2, e.clientY - r.y - r.height / 2) < 90;
      };
      arena.onpointerdown = (e) => {
        if (caught >= 3 || !near(e)) { first = null; return; }
        // Two fingers clap; a mouse has only one, so there a click counts.
        if (e.pointerType !== 'mouse' && !(first && first.id !== e.pointerId && Date.now() - first.at < 500)) { first = { id: e.pointerId, at: Date.now() }; return; }
        first = null;
        beep(200, 80); navigator.vibrate?.(80);
        score.textContent = `${++caught} / 3`;
        wait = 0;
        if (caught === 3) { bug.textContent = '💥'; finish(); } else fly();
      };
      fly();
      box.append(how('mosquito'), score, arena);
    },

    lockpick(box, { finish }) {
      const pins = [0, 1, 2, 3].map(() => div('pin', el('i')));
      let set = 0, at = 0, step = 4;
      const paint = () => pins.forEach((p, i) => {
        p.classList.toggle('ok', i < set);
        p.firstChild.style.bottom = `${i < set ? 82 : i === set ? at : 0}%`;
      });
      loop(box, 40, () => {
        if (set >= 4) return false;
        at += step;
        if (at >= 90 || at <= 0) { step = -step; at = Math.max(0, Math.min(90, at)); }
        paint();
        return true;
      });
      box.append(how('lockpick'), div('pins', ...pins), el('button', { className: 'primary stop', textContent: t('push'), onpointerdown: () => {
        if (set >= 4) return;
        if (at >= 68) { set++; at = 0; step = 4 + set; beep(400 + set * 150); }
        else { set = Math.max(0, set - 1); at = 0; step = 4 + set; beep(150); }
        paint();
        if (set === 4) finish();
      } }));
    },

    tower(box, { finish }) {
      const site = div('site');
      const score = el('h2', {}, '0 / 5');
      let placed = [], x = 0, step = 1.6;
      const swing = div('block');
      const draw = (node, left, width, level) => { node.style.left = `${left}%`; node.style.width = `${width}%`; node.style.bottom = `${level * 34}px`; };
      const width = () => placed.at(-1)?.width ?? 44;
      loop(box, 30, () => {
        if (placed.length >= 5) return false;
        x += step;
        if (x > 100 - width() || x < 0) { step = -step; x = Math.max(0, Math.min(100 - width(), x)); }
        draw(swing, x, width(), placed.length + 1);
        return true;
      });
      const drop = () => {
        if (placed.length >= 5) return;
        const below = placed.at(-1) ?? { left: 28, width: 44 };
        const left = Math.max(x, below.left), right = Math.min(x + width(), below.left + below.width);
        if (right - left < 7) { // missed: the tower falls
          placed = []; beep(110, 300);
          site.replaceChildren(base, swing);
        } else {
          const node = div('block');
          draw(node, left, right - left, placed.length + 1);
          placed.push({ left, width: right - left });
          site.append(node);
          beep(300 + placed.length * 120);
        }
        score.textContent = `${placed.length} / 5`;
        if (placed.length === 5) { swing.remove(); finish(); }
      };
      const base = div('block base');
      draw(base, 28, 44, 0);
      site.append(base, swing);
      box.append(how('tower'), score, site, el('button', { className: 'primary stop', textContent: t('drop'), onpointerdown: drop }));
    },

    clock(box, { finish }) {
      const goal = { h: 1 + random(12), m: random(12) * 5 };
      let h = goal.h % 12 + 1, m = (goal.m + 30) % 60, hand = null, solved = false;
      const face = svg('svg', { viewBox: '-100 -100 200 200', class: 'play board dialface' });
      const paint = () => {
        const line = (turn, length, wide, colour) => svg('line', { x1: 0, y1: 0, x2: Math.sin(turn * 2 * Math.PI) * length, y2: -Math.cos(turn * 2 * Math.PI) * length, stroke: colour, 'stroke-width': wide, 'stroke-linecap': 'round' });
        face.replaceChildren(svg('circle', { r: 96, fill: '#f3f4ff' }),
          ...Array.from({ length: 12 }, (_, i) => svg('text', { x: Math.sin(((i + 1) / 12) * 2 * Math.PI) * 80, y: -Math.cos(((i + 1) / 12) * 2 * Math.PI) * 80 + 5, 'font-size': 15, 'text-anchor': 'middle', fill: '#1a1f4d' }, String(i + 1))),
          line(m / 60, 68, 4, '#1a1f4d'), line(h / 12, 42, 8, '#ff4d5e'), svg('circle', { r: 6, fill: '#1a1f4d' }));
      };
      const turn = (e) => {
        if (!hand || solved) return;
        const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(face.getScreenCTM().inverse());
        const part = (Math.atan2(p.x, -p.y) / (2 * Math.PI) + 1) % 1;
        if (hand === 'h') h = Math.round(part * 12) || 12;
        else m = (Math.round(part * 12) * 5) % 60;
        paint();
      };
      face.onpointerdown = (e) => {
        const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(face.getScreenCTM().inverse());
        hand = Math.hypot(p.x, p.y) < 52 ? 'h' : 'm';
        face.setPointerCapture(e.pointerId);
        turn(e);
      };
      face.onpointermove = turn;
      face.onpointerup = face.onpointercancel = () => {
        hand = null;
        if (!solved && h === goal.h && m === goal.m) { solved = true; finish(); }
      };
      paint();
      box.append(how('clock'), el('h1', {}, `${goal.h}:${String(goal.m).padStart(2, '0')}`), face);
    },

    scale(box, { finish }) {
      const weights = [1, 2, 3, 5, 7, 11];
      const goal = mixed(weights).slice(0, 3).reduce((a, b) => a + b, 0);
      const on = new Set();
      const beam = div('beam', div('dish', `📦 ${goal}`), div('dish', '0'));
      let solved = false;
      const buttons = weights.map((w) => el('button', { textContent: `${w} kg`, onclick: (e) => {
        if (solved) return;
        if (!on.delete(w)) on.add(w);
        e.currentTarget.classList.toggle('primary', on.has(w));
        const sum = [...on].reduce((a, b) => a + b, 0);
        beam.lastChild.textContent = sum;
        beam.style.transform = `rotate(${Math.max(-12, Math.min(12, sum - goal))}deg)`;
        beep(300 + sum * 20);
        if (sum === goal) { solved = true; finish(); }
      } }));
      beam.style.transform = 'rotate(-12deg)';
      box.append(how('scale'), div('balance', beam, div('foot', '▲')), div('five three', ...buttons));
    },

    custom(box, { finish, room }) {
      box.append(el('h2', {}, room.text || t('task_custom')), el('button', { className: 'primary', textContent: t('how_custom'), onclick: finish }));
    },
  };
})();
