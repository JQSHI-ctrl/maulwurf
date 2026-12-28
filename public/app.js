'use strict';
const $ = (id) => document.getElementById(id);
// ?test keeps the session per tab, so one computer can play several people.
const store = new URLSearchParams(location.search).has('test') ? sessionStorage : localStorage;
const LANGS = ['de', 'en', 'pt'];
const guess = navigator.language.slice(0, 2);
let lang = store.getItem('mw_lang') || (LANGS.includes(guess) ? guess : 'en');
let token = store.getItem('mw_token');
let photo = store.getItem('mw_photo');
let ws, state = null, floor = 0, selected = null, jokerLock = false;
let bannerKey = '';
const photos = new Map();

const t = (key, vars = {}) => String(I18N[lang][key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k]);
const secs = (ms) => Math.ceil(ms / 1000);
function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children);
  return n;
}
function svg(tag, attrs, content) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (content) n.textContent = content;
  return n;
}
// Rebuild only on change, so the updates every second do not swallow taps.
function fill(node, key, build) {
  const k = JSON.stringify([lang, key]);
  if (node.dataset.key === k) return;
  node.dataset.key = k;
  node.replaceChildren(...build());
}
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3000);
}
// Without a photo there is no src, so no broken-image icon shows.
const face = (id, cls = 'face') => el('img', { className: cls, alt: '', ...(photos.has(id) && { src: photos.get(id) }) });

// ---------- connection ----------
const send = (msg) => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { if (token) send({ type: 'rejoin', token }); };
  ws.onclose = () => { if (token) toast(t('offline')); setTimeout(connect, 2000); };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'joined') { token = m.token; store.setItem('mw_token', token); }
    else if (m.type === 'photo') photos.set(m.id, m.data);
    else if (m.type === 'gone') { token = state = null; photos.clear(); store.removeItem('mw_token'); render(); }
    else if (m.type === 'error') toast(t(m.key));
    else if (m.type === 'state') {
      const first = !state;
      state = m.state;
      // The host's phone remembers the house for the next time.
      if (first && state.you.host && state.phase === 'lobby' && !state.rooms.length && !state.stations.length) restorePlan();
      // An emptied plan is remembered too, or deleted things would come back.
      if (state.you.host && state.phase === 'lobby' && (!first || state.rooms.length || state.stations.length)) {
        store.setItem('mw_plan', JSON.stringify({ rooms: state.rooms, stations: state.stations }));
      }
      render();
      effects();
    }
  };
}

// ---------- floor plan ----------
let mode = 'rooms';   // what a touch on the editor does: draw rooms or place tasks
let brush = 'mix';    // task type that gets placed next
let picked = null;    // selected station

const WAY = '~way';
const inRoom = (s) => (r) => r.floor === s.floor && s.x >= r.x && s.x < r.x + r.w && s.y >= r.y && s.y < r.y + r.h;
const roomOf = (s, rooms = state.rooms) => rooms.findLast(inRoom(s))?.name ?? t('outside');
const stationById = (id) => state.stations.find((s) => s.id === id);
const zoneName = (key) => (key === WAY ? t('on_way') : state.zones.find((z) => z.key === key)?.name || t('outside'));
const isTool = (s) => ['cams', 'vitals', 'radar'].includes(s.task);
const isMeet = (s) => s.task === 'meet';
const savePlan = (rooms, stations) => send({ type: 'plan', rooms, stations });

// Every task belongs to one of these groups.
const CATEGORIES = {
  watch: ['cams', 'vitals', 'radar'],
  time: ['sprint'],
  tech: ['wires', 'card', 'download', 'rocks', 'calibrate', 'simon', 'switches', 'numbers', 'slider', 'screws', 'hold', 'safe', 'laser', 'pipes', 'radio', 'lockpick'],
  house: ['trash', 'wipe', 'plants', 'pairs', 'order', 'suitcase', 'mosquito', 'custom'],
  brain: ['memory', 'math', 'maze', 'colors', 'odd', 'shadows', 'tower', 'clock', 'scale'],
  other: ['mix', 'meet'],
};
const categoryOf = (kind) => Object.keys(CATEGORIES).find((c) => CATEGORIES[c].includes(kind));

function restorePlan() {
  const saved = JSON.parse(store.getItem('mw_plan') || 'null');
  if (!saved) return;
  // Plans saved by the first version had one task per room.
  if (Array.isArray(saved)) {
    savePlan(saved, saved.filter((r) => r.task !== 'none').map((r) => ({
      id: r.id, floor: r.floor, x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2), task: r.task, text: r.text, code: r.code,
    })));
  } else savePlan(saved.rooms, saved.stations);
}

// One short sentence per task or device.
const describe = (kind) => t(['mix', 'custom', 'cams', 'vitals', 'radar', 'hold', 'meet', 'sprint'].includes(kind) ? `desc_${kind}` : `how_${kind}`);

const AREA = { x0: -60, y0: -60, x1: 80, y1: 88 }; // GRID in game.js
const zoomOf = (node) => node.viewBox.baseVal.width / 20;

// Shows at least the basic 20 x 28 squares and grows with whatever leaves them.
function fit(node, rooms, stations) {
  let x0 = 0, y0 = 0, x1 = 20, y1 = 28;
  for (const [left, top, right, bottom] of [
    ...rooms.map((r) => [r.x, r.y, r.x + r.w, r.y + r.h]),
    ...stations.map((s) => [s.x, s.y, s.x + 1, s.y + 1]),
  ]) {
    if (left < 1) x0 = Math.min(x0, Math.floor(left) - 3);
    if (top < 1) y0 = Math.min(y0, Math.floor(top) - 3);
    if (right > 19) x1 = Math.max(x1, Math.ceil(right) + 3);
    if (bottom > 27) y1 = Math.max(y1, Math.ceil(bottom) + 3);
  }
  // Keep the shape, so the map never changes its height on the screen.
  const w = Math.max(x1 - x0, Math.ceil(((y1 - y0) * 5) / 7)), h = Math.max(y1 - y0, (w * 7) / 5);
  x0 -= Math.floor((w - (x1 - x0)) / 2);
  y0 -= Math.floor((h - (y1 - y0)) / 2);
  setView(node, x0, y0, w, h);
}
function setView(node, x, y, w, h) {
  node.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  node.style.setProperty('--k', w / 20);
}

const zoneKey = (name) => name.toLowerCase();
// Rooms with one name are drawn as one shape: outlines first, the fills cover the inner lines.
function drawRooms(rooms, here) {
  const zones = new Map();
  for (const r of rooms) zones.set(zoneKey(r.name), [...(zones.get(zoneKey(r.name)) ?? []), r]);
  const items = [];
  for (const [key, parts] of zones) {
    const box = (r, cls) => svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, class: `${cls} ${key === here ? 'here' : ''}` });
    items.push(...parts.map((r) => box(r, 'edge')), ...parts.map((r) => box(r, 'room')));
  }
  for (const parts of zones.values()) {
    const r = parts.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    items.push(svg('text', { x: r.x + 0.3, y: r.y + 1, class: 'name' }, r.name));
  }
  return items;
}

function floorsOf() {
  return [...new Set([0, ...state.rooms.map((r) => r.floor), ...state.stations.map((s) => s.floor)])].sort();
}

function drawPlan(node, floorsNode, markStation, here) {
  const { rooms, stations } = state;
  const floors = node.id === 'editor' && state.you.host ? [0, 1, 2] : floorsOf();
  if (!floors.includes(floor)) floor = 0;
  fill(floorsNode, [floors, floor], () => floors.length < 2 ? [] : floors.map((f) => el('button', {
    textContent: `${t('floor')} ${f}`, className: f === floor ? 'on' : '',
    onclick: () => { floor = f; selected = picked = null; render(); },
  })));
  // Not while dragging: the map would slide away under the finger.
  if (node.id === 'editor' ? !drag : !view) fit(node, rooms, stations);
  else if (node.id === 'map') applyView();
  const k = zoomOf(node);
  const held = (o, kinds) => (node.id === 'editor' && drag && kinds.includes(drag.kind) && drag.id === o.id ? drag.now : o);
  const items = drawRooms(rooms.filter((r) => r.floor === floor).map((r) => held(r, ['move', 'size'])), here);
  for (const s of stations.filter((s) => s.floor === floor).map((s) => held(s, ['station']))) {
    items.push(svg('circle', { cx: s.x + 0.5, cy: s.y + 0.5, r: k, class: `station ${markStation(s)}` }));
    items.push(svg('text', { x: s.x + 0.5, y: s.y + 0.5 + 0.5 * k, class: 'icon' }, ICONS[s.task]));
  }
  const sel = node.id === 'editor' && state.you.host && mode === 'rooms' && rooms.find((r) => r.id === selected && r.floor === floor);
  if (sel) {
    const r = held(sel, ['move', 'size']);
    items.push(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, class: 'sel' }));
    items.push(svg('circle', { cx: r.x + r.w, cy: r.y + r.h, r: k, class: 'handle' }), svg('text', { x: r.x + r.w, y: r.y + r.h + 0.45 * k, class: 'icon' }, '⤡'));
  }
  const x = node.id === 'editor' && removeSpot();
  if (x) items.push(svg('circle', { cx: x.x, cy: x.y, r: 0.9 * k, class: 'del' }), svg('text', { x: x.x, y: x.y + 0.32 * k, class: 'icon' }, '✕'));
  node.replaceChildren(...items);
}

// The red ✕ next to the selected room or task, so deleting needs no scrolling.
function removeSpot() {
  if (!state.you.host || drag?.kind === 'move' || drag?.kind === 'size' || drag?.moved) return null;
  if (mode === 'rooms') {
    const r = state.rooms.find((r) => r.id === selected && r.floor === floor);
    return r && { x: r.x + r.w, y: r.y };
  }
  const s = state.stations.find((s) => s.id === picked && s.floor === floor);
  return s && { x: s.x + 0.5 + 2.1 * zoomOf($('editor')), y: s.y + 0.5 - 1.3 * zoomOf($('editor')) };
}
function removeSelected() {
  if (mode === 'rooms') {
    const id = selected;
    selected = null;
    changePlan(state.rooms.filter((r) => r.id !== id), state.stations);
  } else {
    const id = picked;
    picked = null;
    changePlan(state.rooms, state.stations.filter((s) => s.id !== id));
  }
}

let drag = null; // what the finger is holding: { kind, id, at, orig, now }
const nextId = (list) => Math.max(0, ...list.map((o) => o.id)) + 1;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const selectedRoom = () => state.rooms.find((r) => r.id === selected && r.floor === floor);

// What is under the finger? Handles are generous on purpose.
function hit(at) {
  const x = removeSpot();
  if (x && Math.hypot(x.x - at.x, x.y - at.y) < 1.2 * zoomOf($('editor'))) return { kind: 'remove' };
  if (mode === 'tasks') {
    const s = state.stations.findLast((s) => s.floor === floor && Math.hypot(s.x + 0.5 - at.x, s.y + 0.5 - at.y) < 1.5 * zoomOf($('editor')));
    return s && { kind: 'station', id: s.id, orig: s };
  }
  const sel = selectedRoom();
  if (sel && Math.hypot(sel.x + sel.w - at.x, sel.y + sel.h - at.y) < 1.8 * zoomOf($('editor'))) return { kind: 'size', id: sel.id, orig: sel };
  const r = state.rooms.findLast((r) => r.floor === floor && at.x >= r.x && at.x < r.x + r.w && at.y >= r.y && at.y < r.y + r.h);
  return r && { kind: 'move', id: r.id, orig: r };
}
function dragged(at) {
  const o = drag.orig;
  const dx = Math.round(at.x - drag.at.x), dy = Math.round(at.y - drag.at.y);
  if (drag.kind === 'size') return { ...o, w: clamp(o.w + dx, 2, AREA.x1 - o.x), h: clamp(o.h + dy, 2, AREA.y1 - o.y) };
  return { ...o, x: clamp(o.x + dx, AREA.x0, AREA.x1 - (o.w ?? 1)), y: clamp(o.y + dy, AREA.y0, AREA.y1 - (o.h ?? 1)) };
}
// Show the change at once; the server's answer follows.
function changePlan(rooms, stations) {
  state.rooms = rooms;
  state.stations = stations;
  savePlan(rooms, stations);
  render();
}
const swap = (list, item) => list.map((o) => (o.id === item.id ? item : o));

// Scrolling the page stays possible unless the finger is on something movable.
$('editor').addEventListener('touchstart', (e) => {
  if (state?.you.host && hit(planPoint($('editor'), e.touches[0]))) e.preventDefault();
}, { passive: false });
let down = null;
$('editor').onpointerdown = (e) => {
  if (!state?.you.host) return;
  down = planPoint($('editor'), e);
  const found = hit(down);
  if (!found) return;
  drag = { ...found, at: down, now: found.orig };
  if (found.kind === 'remove') return;
  if (found.kind === 'station') picked = found.id;
  else selected = found.id;
  $('editor').setPointerCapture(e.pointerId);
  render();
};
$('editor').onpointermove = (e) => {
  if (!drag || drag.kind === 'remove') return;
  drag.now = dragged(planPoint($('editor'), e));
  drag.moved ||= drag.now.x !== drag.orig.x || drag.now.y !== drag.orig.y;
  render();
};
$('editor').onpointerup = (e) => {
  if (!down) return;
  const end = planPoint($('editor'), e);
  const tap = Math.hypot(end.x - down.x, end.y - down.y) < 0.7 * zoomOf($('editor'));
  const held = drag;
  down = drag = null;
  if (held?.kind === 'remove') {
    if (tap) removeSelected();
  } else if (held) {
    if (held.kind === 'station') changePlan(state.rooms, swap(state.stations, held.now));
    else changePlan(swap(state.rooms, held.now), state.stations);
  } else if (tap && mode === 'tasks') {
    picked = nextId(state.stations);
    changePlan(state.rooms, [...state.stations, { id: picked, floor, x: clamp(Math.floor(end.x), AREA.x0, AREA.x1 - 1), y: clamp(Math.floor(end.y), AREA.y0, AREA.y1 - 1), task: brush, text: '' }]);
  } else if (tap) {
    selected = null;
    render();
  }
};
// While a room or task is being dragged the page must not scroll along.
$('editor').addEventListener('touchmove', (e) => { if (drag && drag.kind !== 'remove') e.preventDefault(); }, { passive: false });
$('editor').onpointercancel = () => { down = drag = null; render(); };

// A new room appears ready-made at the first free spot.
function addRoom() {
  const here = state.rooms.filter((r) => r.floor === floor);
  const [w, h] = [7, 6];
  let spot = { x: 6, y: 11 };
  search: for (let y = 1; y + h <= 28; y++) {
    for (let x = 1; x + w <= 20; x++) {
      if (here.every((r) => x >= r.x + r.w || x + w <= r.x || y >= r.y + r.h || y + h <= r.y)) { spot = { x, y }; break search; }
    }
  }
  selected = nextId(state.rooms);
  changePlan([...state.rooms, { id: selected, floor, ...spot, w, h, name: `${t('room')} ${selected}` }], state.stations);
}
function nudge(dx, dy, dw, dh) {
  const r = selectedRoom();
  if (!r) return;
  const w = clamp(r.w + dw, 2, AREA.x1 - r.x), h = clamp(r.h + dh, 2, AREA.y1 - r.y);
  changePlan(swap(state.rooms, { ...r, w, h, x: clamp(r.x + dx, AREA.x0, AREA.x1 - w), y: clamp(r.y + dy, AREA.y0, AREA.y1 - h) }), state.stations);
}
$('addRoom').onclick = addRoom;
for (const b of document.querySelectorAll('[data-nudge]')) b.onclick = () => nudge(...b.dataset.nudge.split(',').map(Number));

const editRoom = (changes) => savePlan(state.rooms.map((r) => (r.id === selected ? { ...r, ...changes } : r)), state.stations);
const editStation = (changes) => savePlan(state.rooms, state.stations.map((s) => (s.id === picked ? { ...s, ...changes } : s)));
$('roomName').onchange = () => editRoom({ name: $('roomName').value });
$('roomDelete').onclick = removeSelected;
$('stationTask').onchange = () => editStation({ task: $('stationTask').value });
$('stationText').onchange = () => editStation({ text: $('stationText').value });
$('stationDelete').onclick = removeSelected;
$('modeRooms').onclick = () => { mode = 'rooms'; picked = null; render(); };
$('modeTasks').onclick = () => { mode = 'tasks'; selected = null; render(); };

// ---------- the player's map: pan and zoom ----------
let view = null; // null shows the whole house; otherwise the part the player chose
const planPoint = (node, e) => new DOMPoint(e.clientX, e.clientY).matrixTransform(node.getScreenCTM().inverse());
function applyView() {
  const box = $('map').getBoundingClientRect();
  if (!view || !box.width) return;
  const h = (view.w * box.height) / box.width;
  setView($('map'), view.x - view.w / 2, view.y - h / 2, view.w, h);
}
function grabView() {
  if (view) return;
  const node = $('map'), box = node.getBoundingClientRect(), v = node.viewBox.baseVal;
  const unit = Math.max(v.width / box.width, v.height / box.height);
  view = { x: v.x + v.width / 2, y: v.y + v.height / 2, w: box.width * unit };
}
function zoomMap(factor) {
  grabView();
  view.w = clamp(view.w * factor, 6, 160);
  renderMap();
}
const fingers = new Map();
$('map').onpointerdown = (e) => { $('map').setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
$('map').onpointermove = (e) => {
  const old = fingers.get(e.pointerId);
  if (!old) return;
  grabView();
  const unit = view.w / $('map').getBoundingClientRect().width;
  const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
  if (other) {
    const before = Math.hypot(old.x - other.x, old.y - other.y), after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
    if (after > 10) view.w = clamp(view.w * (before / after), 6, 160);
  }
  const share = other ? 0.5 : 1;
  view.x -= (e.clientX - old.x) * unit * share;
  view.y -= (e.clientY - old.y) * unit * share;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  renderMap();
};
$('map').onpointerup = $('map').onpointercancel = (e) => fingers.delete(e.pointerId);
$('zoomIn').onclick = () => zoomMap(0.7);
$('zoomOut').onclick = () => zoomMap(1.4);
$('zoomAll').onclick = () => { view = null; renderMap(); };

// Only the own last check-in is marked.
function renderMap() {
  const { sabotage, locked, you } = state;
  const open = new Set(you.tasks.filter((x) => !x.done).map((x) => x.station));
  const here = you.room === WAY ? you.lastRoom : you.room;
  drawPlan($('map'), $('playFloors'), (s) => (sabotage?.station === s.id ? 'alarm-room' : locked.includes(s.id) ? 'locked' : open.has(s.id) ? 'task' : isTool(s) ? 'tool' : isMeet(s) ? 'meet' : ''), here);
  const parts = state.rooms.filter((r) => r.floor === floor && zoneKey(r.name) === here);
  if (!parts.length) return;
  const r = parts.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
  const k = zoomOf($('map'));
  const x = r.x + r.w / 2, y = r.y + r.h / 2;
  $('map').append(svg('circle', { cx: x, cy: y, r: 0.9 * k, class: 'me' }), svg('text', { x, y: y + 0.45 * k, class: 'icon' }, you.room === WAY ? '🏃' : '🧍'));
}

// ---------- check-in ----------
let lastRoom = null;
function renderCheckins() {
  const { you, zones } = state;
  const blocked = you.corpse || !!you.dark;
  fill($('checkins'), [zones, you.room, blocked], () => zones.map((z) => el('button', {
    textContent: `${you.room === z.key ? '📍 ' : ''}${zoneName(z.key)}`, className: you.room === z.key ? 'on' : '', disabled: blocked,
    onclick: () => send({ type: 'checkin', room: z.key }),
  })));
  $('onWay').textContent = `🏃 ${t('on_way')}`;
  $('onWay').className = you.room === WAY ? 'way on' : 'way';
  $('onWay').disabled = blocked;
  if (you.room === lastRoom) return;
  lastRoom = you.room;
  // The map follows to the floor of the new room.
  const room = state.rooms.find((r) => zoneKey(r.name) === you.room);
  if (room) floor = room.floor;
}
$('onWay').onclick = () => send({ type: 'checkin', room: WAY });

// ---------- tasks ----------
const withNotes = () => !!state.settings.notes;
const openButton = (s, label) => el('button', { className: 'go primary', textContent: label ?? t('open'), onclick: () => send({ type: 'use', station: s.id }) });

// Own tasks and the devices, sorted by category.
function renderTasks() {
  const { you, locked, stations } = state;
  const entries = [
    ...you.tasks.map((x, index) => ({ kind: x.kind, s: stationById(x.station), task: x, index })),
    ...(you.alive ? stations.filter(isTool).map((s) => ({ kind: s.task, s })) : []),
  ].filter((e) => e.s);
  fill($('tasks'), [you.tasks, locked, stations, state.rooms, you.room, you.timer?.index, you.alive, withNotes()], () => Object.keys(CATEGORIES).flatMap((c) => {
    const group = entries.filter((e) => categoryOf(e.kind) === c);
    if (!group.length) return [];
    return [el('li', { className: 'category' }, t(`cat_${c}`)), ...group.map(({ kind, s, task, index }) => {
      const done = task?.done;
      const shut = locked.includes(s.id);
      const here = you.room === s.zone;
      const running = you.timer && you.timer.index === index;
      return el('li', { className: done ? 'done' : here ? 'near' : '' },
        el('span', { className: 'task-icon' }, done ? '✅' : shut ? '🔒' : ICONS[kind]),
        el('span', { className: 'grow' }, el('b', {}, roomOf(s)), el('small', {}, `${t(`task_${kind}`)}${floorsOf().length > 1 ? ` · ${t('floor')} ${s.floor}` : ''}${running ? ` · ${t('running')}` : ''}`)),
        ...(done || shut || withNotes() || running ? [] : [here ? openButton(s) : el('small', { className: 'far' }, t('check_in_first'))]));
    })];
  }));
  renderAction();
}

// What can be done in this room right now sits at the bottom of the screen.
function renderAction() {
  const { you, locked, stations, sabotage } = state;
  const here = withNotes() || you.corpse ? [] : stations.filter((s) => s.zone === you.room && !isMeet(s) && !locked.includes(s.id));
  const mine = (s) => you.tasks.find((x, i) => x.station === s.id && !x.done && you.timer?.index !== i);
  const broken = you.alive && here.find((s) => s.id === sabotage?.station);
  const spot = broken || here.find(mine);
  fill($('action'), [spot?.id, !!broken, spot && mine(spot)?.kind, you.room], () => {
    if (!spot) return [];
    const kind = mine(spot)?.kind;
    return [openButton(spot, broken ? t('repair') : `${ICONS[kind]} ${t(`task_${kind}`)}: ${t('open')}`)];
  });
}

// ---------- the timed run ----------
function renderSprint() {
  const timer = state.phase === 'play' ? state.you.timer : null;
  $('sprint').hidden = !timer;
  if (!timer) return;
  $('sprintText').textContent = t('run_to', { room: zoneName(timer.dest), s: secs(timer.left) });
  $('sprintBar').style.width = `${(timer.left / timer.total) * 100}%`;
  $('arrive').hidden = state.you.room !== timer.dest;
}
$('arrive').onclick = () => send({ type: 'arrive' });

// ---------- devices ----------
function renderTool() {
  const { you } = state;
  const tool = you.viewing;
  const feed = you.cam;
  $('tool').hidden = !tool && !feed;
  if (!tool && !feed) { $('toolBody').dataset.key = ''; return; }
  const kind = tool?.kind ?? 'cams';
  $('toolTitle').textContent = `${ICONS[kind]} ${t(`task_${kind}`)}`;
  $('toolLeft').textContent = tool ? secs(tool.left) : '';
  if (feed) {
    fill($('toolBody'), [feed.zone, feed.people, state.zones, photos.size], () => [
      el('div', { className: 'chips center' }, ...state.zones.map((z) => el('button', {
        textContent: zoneName(z.key), className: z.key === feed.zone ? 'on' : '', onclick: () => send({ type: 'look', room: z.key }),
      }))),
      el('div', { className: 'screen' }, ...(!feed.zone ? [el('p', {}, t('pick_cam'))]
        : !feed.people.length ? [el('p', {}, t('cam_empty'))]
        : feed.people.map((p) => el('div', { className: `vital ${p.body ? 'flat' : ''}` }, face(p.id), el('b', {}, p.name), el('span', {}, p.body ? '☠️' : ''))))),
    ]);
  } else if (tool.kind === 'vitals') {
    fill($('toolBody'), tool.people, () => tool.people.map((p) => el('div', { className: `vital ${p.alive ? '' : 'flat'}` },
      face(p.id), el('b', {}, p.name), el('span', { className: 'pulse' }, el('i')), el('span', {}, p.alive ? '❤️' : '💀'))));
  } else {
    fill($('toolBody'), tool.counts, () => tool.counts.map((c) => el('div', { className: 'vital' },
      el('b', { className: 'grow' }, zoneName(c.key)), el('span', {}, '🟠'.repeat(c.n) || '—'))));
  }
}
$('toolClose').onclick = () => send({ type: 'cancel' });

// ---------- secret drawer ----------
// Everyone has the same button, so a glance over the shoulder gives nothing away.
let drawerTimer = null;
function closeDrawer() {
  clearTimeout(drawerTimer);
  $('secret').hidden = true;
}
function armDrawer() {
  clearTimeout(drawerTimer);
  drawerTimer = setTimeout(closeDrawer, 12_000);
}
function holdButton(node, onHold, onRelease = () => {}) {
  let timer = null;
  const stop = () => { clearTimeout(timer); timer = null; node.classList.remove('holding'); onRelease(); };
  node.onpointerdown = () => { node.classList.add('holding'); timer = setTimeout(onHold, 700); };
  node.onpointerup = node.onpointerleave = node.onpointercancel = stop;
  node.oncontextmenu = (e) => e.preventDefault();
}
holdButton($('secretBtn'), () => { $('secret').hidden = false; armDrawer(); navigator.vibrate?.(30); });
$('secret').onpointerdown = armDrawer;
$('secretClose').onclick = closeDrawer;

// ---------- screens ----------
let wake = null;
// Phones must not fall asleep in the middle of a round.
async function keepAwake(on) {
  if (!on) { wake?.release().catch(() => {}); wake = null; return; }
  if (wake && !wake.released) return;
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* low battery or unsupported */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(state && state.phase !== 'lobby'); });
document.addEventListener('pointerdown', () => keepAwake(state && state.phase !== 'lobby'));

function applyLanguage() {
  document.documentElement.lang = lang;
  $('lang').textContent = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length].toUpperCase();
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
  for (const n of document.querySelectorAll('[data-ph]')) n.placeholder = t(n.dataset.ph);
  fill($('stationTask'), 'tasks', () => Object.entries(CATEGORIES).map(([c, kinds]) => el('optgroup', { label: t(`cat_${c}`) },
    ...kinds.map((k) => el('option', { value: k, textContent: `${ICONS[k]} ${t(`task_${k}`)}` })))));
}

const OVERLAYS = ['pad', 'secret', 'tool', 'effect', 'meeting', 'deaths', 'dark', 'corpse', 'pause', 'witness', 'hostMenu', 'testPanel', 'banner', 'sprint', 'watched'];
function render() {
  const phase = state?.phase;
  $('home').hidden = !!state;
  $('lobby').hidden = phase !== 'lobby';
  $('play').hidden = !state || phase === 'lobby';
  keepAwake(!!state && phase !== 'lobby');
  $('badge').hidden = !state?.you.code || phase === 'lobby';
  document.body.classList.toggle('playing', !$('badge').hidden);
  $('hostBar').hidden = !state?.you.host || phase === 'lobby';
  $('testBtn').hidden = !state?.test;
  if (phase !== 'play') { jokerLock = false; closePad(); closeDrawer(); closeTask(); }
  if (!state || phase === 'lobby') {
    for (const id of OVERLAYS) $(id).hidden = true;
    bannerKey = ''; view = null; lastRoom = null; deathsSeen = witnessSeen = 0;
    if (state) renderLobby();
    return;
  }
  renderPlay();
  renderMeeting();
  renderBanner();
  renderStates();
  renderHost();
  renderTest();
}

function renderLobby() {
  const { you, players, settings } = state;
  fill($('players'), [players, photos.size, you.host], () => players.map((p) =>
    el('li', { className: p.connected ? '' : 'off' }, face(p.id), el('span', { className: 'grow' }, `${p.host ? '👑 ' : p.bot ? '🤖 ' : ''}${p.name}`),
      ...(you.host && p.id !== you.id ? [el('button', { className: 'kick', textContent: '✕', onclick: () => kick(p) })] : []))));
  $('editTools').hidden = !you.host;
  $('editHint').textContent = t(!you.host ? 'view_hint' : mode === 'rooms' ? 'edit_hint' : 'place_hint');
  $('editor').classList.toggle('editable', you.host);
  $('modeRooms').className = mode === 'rooms' ? 'on' : '';
  $('modeTasks').className = mode === 'tasks' ? 'on' : '';
  drawPlan($('editor'), $('lobbyFloors'), (s) => (s.id === picked ? 'sel' : isMeet(s) ? 'meet' : ''));
  $('addRoom').hidden = !you.host || mode !== 'rooms';
  $('palette').hidden = !you.host || mode !== 'tasks';
  fill($('palette'), [brush, mode, you.host], () => Object.entries(CATEGORIES).flatMap(([c, kinds]) => [el('b', { className: 'category' }, t(`cat_${c}`)), ...kinds.map((k) => el('button', {
    className: k === brush ? 'on' : '', onclick: () => { brush = k; render(); },
  }, el('span', { className: 'task-icon' }, ICONS[k]), el('span', {}, el('b', {}, t(`task_${k}`)), el('small', {}, describe(k)))))]));
  fill($('nameChips'), 'chips', () => t('room_names').split(',').map((name) => el('button', { textContent: name, onclick: () => editRoom({ name }) })));
  const room = you.host && mode === 'rooms' && state.rooms.find((r) => r.id === selected);
  $('roomPanel').hidden = !room;
  if (room && document.activeElement !== $('roomName')) $('roomName').value = room.name;
  const station = you.host && mode === 'tasks' && stationById(picked);
  $('stationPanel').hidden = !station;
  if (station) {
    for (const [id, value] of [['stationTask', station.task], ['stationText', station.text]]) {
      if (document.activeElement !== $(id)) $(id).value = value;
    }
    $('stationText').hidden = station.task !== 'custom';
    $('stationDesc').textContent = describe(station.task);
  }
  $('hostOnly').hidden = !you.host;
  $('wait').hidden = you.host;
  $('testStart').hidden = players.some((p) => !p.bot && p.id !== you.id);
  // Built once per language; values are only written while not being edited.
  fill($('settings'), 'settings', () => Object.keys(settings).filter((k) => k !== 'notes').map((k) => el('label', {}, t(`set_${k}`), el('input', {
    type: 'number', id: `set_${k}`, inputMode: 'numeric',
    onchange: (e) => { send({ type: 'settings', settings: { [k]: Number(e.target.value) } }); e.target.blur(); },
  }))));
  for (const [k, v] of Object.entries(settings)) if (k !== 'notes' && document.activeElement !== $(`set_${k}`)) $(`set_${k}`).value = v;
  $('modeFree').className = settings.notes ? '' : 'on';
  $('modeNotes').className = settings.notes ? 'on' : '';
  $('modeHint').textContent = t(settings.notes ? 'with_notes_hint' : 'without_notes_hint');
  $('notesBox').hidden = !settings.notes;
  if (you.host && settings.notes) {
    fill($('notes'), [state.stations, state.rooms], () => state.stations.filter((s) => !isMeet(s)).map((s) =>
      el('li', {}, el('b', {}, s.code ?? ''), ` · ${ICONS[s.task]} ${roomOf(s)} (${t('floor')} ${s.floor})`)));
  }
}

function renderPlay() {
  const { you, sabotage } = state;
  const mole = you.role === 'mole';
  fill($('badge'), you.code, () => [el('small', {}, t('your_code')), el('b', {}, you.code)]);
  $('corpseCode').textContent = you.code;
  $('secretRole').textContent = `${t(`role_${you.role}`)}${you.special ? ` · ${t(`role_${you.special}`)}` : ''}`;
  $('secretText').textContent = t(!you.alive ? 'ghost' : you.special ? `text_${you.special}` : `text_${you.role}`);
  $('roleText').textContent = t(!you.alive ? 'ghost' : withNotes() ? 'play_hint_notes' : 'play_hint');
  $('progress').value = state.progress;
  $('percent').textContent = `${Math.round(state.progress * 100)} %`;
  $('alarm').hidden = !sabotage;
  if (sabotage) $('alarm').textContent = t('alarm', { room: zoneName(sabotage.zone), s: secs(sabotage.left) });
  renderCheckins();
  renderTasks();
  renderMap();
  renderSprint();
  renderTool();
  $('codebar').hidden = !withNotes();

  $('moleBox').hidden = !mole || !you.alive;
  $('cooldown').textContent = you.strikeIn ? `☠️ ${secs(you.strikeIn)} s` : '☠️ ✓';
  $('blackout').textContent = you.blackoutIn ? t('blackout_wait', { s: secs(you.blackoutIn) }) : `💡 ${t('blackout')}`;
  $('blackout').disabled = you.blackoutIn > 0;
  $('sabotage').textContent = you.sabotageIn ? t('sabotage_wait', { s: secs(you.sabotageIn) }) : `🚨 ${t('sabotage')}`;
  $('sabotage').disabled = you.sabotageIn > 0 || !!sabotage;
  fill($('jokers'), [you.jokers, secs(you.jokerIn), jokerLock, you.lockable, state.rooms], () => [
    ...you.jokers.map((j) => el('button', {
      disabled: you.jokerIn > 0,
      onclick: () => {
        if (j === 'lock') { jokerLock = !jokerLock; render(); } else send({ type: 'joker', name: j });
      },
    }, el('b', {}, `${t(`joker_${j}`)}${you.jokerIn ? ` (${secs(you.jokerIn)})` : ''}`), el('small', {}, t(`joker_${j}_info`)))),
    ...(jokerLock && you.jokers.includes('lock') && !you.jokerIn ? you.lockable.map((s) => el('button', {
      className: 'pick', textContent: `🔒 ${ICONS[s.task]} ${zoneName(s.zone)}`,
      onclick: () => { jokerLock = false; send({ type: 'joker', name: 'lock', station: s.id }); },
    })) : []),
  ]);
  renderEffect();
  $('padBtn').hidden = !you.alive;
  if (!you.alive) closePad();
  $('meetingBtn').hidden = !you.alive || !you.meetings;
  $('meetingBtn').disabled = !!sabotage || state.silent > 0 || !!you.dark;
  $('silent').hidden = !state.silent || !you.alive;
  $('silent').textContent = t('silent', { s: secs(state.silent) });
  if (you.active !== null && you.active !== taskKey) openTask(you.active);
  if (you.active === null) closeTask();
}

// Eyes shut / freeze: covers the phones of everyone who is still in the game.
let effectDismissed = false;
$('effect').onclick = () => { if (state?.you.role === 'mole') { effectDismissed = true; $('effect').hidden = true; } };
function renderEffect() {
  const { you, effect } = state;
  if (!effect) effectDismissed = false;
  const hit = effect && you.alive && !effectDismissed;
  if (hit && $('effect').hidden) { jingle([200, 150, 200]); navigator.vibrate?.(500); }
  $('effect').hidden = !hit;
  if (hit) {
    $('effectIcon').textContent = effect.kind === 'eyes' ? '🙈' : '🥶';
    $('effectText').textContent = t(`effect_${effect.kind}`);
    $('effectLeft').textContent = secs(effect.left);
  }
}

// Watched, blackout, body, pause and what the cameras caught.
let witnessSeen = 0;
function renderStates() {
  const { you, paused, phase } = state;
  const playing = phase === 'play';
  $('watched').hidden = !playing || !you.watched;
  $('dark').hidden = !playing || !you.dark || !you.alive;
  if (you.dark) $('darkLeft').textContent = secs(you.dark);
  $('corpse').hidden = !playing || !you.corpse;
  const saw = you.witness;
  $('witness').hidden = !saw || saw.until === witnessSeen;
  if (saw) {
    $('witnessText').textContent = t('witness', saw);
    $('witnessRoom').textContent = saw.room;
  }
  $('pause').hidden = !paused;
  if (!paused) return;
  const counting = paused.left !== null;
  const where = you.status ?? you.room;
  $('pauseTitle').textContent = t(counting ? 'resume_title' : 'paused');
  $('pauseCount').textContent = counting ? secs(paused.left) : '⏸';
  $('pauseText').textContent = !counting ? t('paused_hint') : where ? t('go_back', { room: zoneName(where) }) : t('go_back_any');
}
$('witnessBtn').onclick = () => { witnessSeen = state.you.witness?.until ?? 0; $('witness').hidden = true; };

// ---------- meeting ----------
let deathsSeen = 0, deathsTimer = null;
function closeDeaths() { clearTimeout(deathsTimer); $('deaths').hidden = true; }
$('deathsBtn').onclick = closeDeaths;
function renderMeeting() {
  const { you, players, meeting, phase } = state;
  $('meeting').hidden = phase !== 'meeting';
  if (phase !== 'meeting') { closeDeaths(); deathsSeen = 0; return; }
  // First a screen showing who died, then the vote.
  if (!deathsSeen) {
    deathsSeen = 1;
    if (meeting.dead.length) {
      $('deaths').hidden = false;
      deathsTimer = setTimeout(closeDeaths, 9000);
    }
  }
  $('deathsTitle').textContent = `☠️ ${t('died')}`;
  fill($('deathsList'), [meeting.dead, photos.size], () => meeting.dead.map((d) => el('figure', {}, face(d.id, 'face huge'), el('figcaption', {}, d.name))));
  $('meetingTitle').textContent = t('meeting');
  const why = meeting.bait !== null ? t('bait_alarm', { room: meeting.bait, body: meeting.body }) : t(meeting.body ? 'found' : 'called', meeting);
  const status = meeting.status && (meeting.status.room === WAY
    ? `🏃 ${t('on_way')}${meeting.status.last ? ` (${t('before', { room: zoneName(meeting.status.last) })})` : ''}`
    : meeting.status.room ? zoneName(meeting.status.room) : t('nowhere'));
  const clue = you.clue && meeting.body === you.clue.victim && you.clue;
  fill($('meetingInfo'), [why, secs(meeting.left), status, clue, meeting.dead, photos.size], () => [
    el('span', {}, `${why} ${t('gather', { s: secs(meeting.left) })}`),
    ...(meeting.dead.length ? [el('span', { className: 'deadrow' }, ...meeting.dead.map((d) => el('span', {}, face(d.id), ` ☠️ ${d.name}`)))] : []),
    el('span', { className: 'card status' }, t('your_status'), el('b', {}, status ?? '—')),
    ...(clue ? [el('span', { className: 'card clue' }, el('b', {}, `🔎 ${t('clue')}`),
      el('span', {}, t('clue_time', clue)), el('span', {}, t('clue_room', { room: clue.room || t('outside') })),
      ...(clue.sabotage ? [el('span', {}, t('clue_sabotage'))] : []))] : []),
  ]);
  fill($('ballot'), [players, meeting.voted, meeting.mine, you.alive, photos.size], () => [
    ...players.filter((p) => p.alive && !p.out).map((p) => el('button', {
      className: meeting.mine === p.id ? 'primary' : '', disabled: !you.alive,
      onclick: () => send({ type: 'vote', id: p.id }),
    }, face(p.id), ` ${p.name} ${meeting.voted.includes(p.id) ? '🗳️' : ''}`)),
    you.alive
      ? el('button', { className: meeting.mine === 0 ? 'primary' : '', textContent: t('skip'), onclick: () => send({ type: 'vote', id: 0 }) })
      : el('p', {}, t('you_dead')),
  ]);
}

function banner(id, title, body, button, action) {
  $('banner').className = 'overlay';
  $('banner').hidden = false;
  $('bannerFace').hidden = !photos.has(id);
  $('bannerFace').src = photos.get(id) ?? '';
  $('bannerTitle').textContent = title;
  $('bannerText').textContent = body;
  $('bannerBtn').textContent = button;
  $('bannerBtn').hidden = !button;
  $('bannerBtn').onclick = action;
  $('bannerHold').hidden = true;
}

function renderBanner() {
  const { you, players, result, phase, winner } = state;
  if (phase === 'end') {
    const names = players.filter((p) => p.role === 'mole').map((p) => p.name).join(', ');
    banner(players.find((p) => p.role === 'mole')?.id, t(`win_${winner}`), t('moles_were', { names }),
      you.host ? t('again') : '', () => send({ type: 'lobby' }));
    bannerKey = 'end';
  } else if (phase === 'result') {
    banner(result.id, result.id ? t(result.mole ? 'out_mole' : 'out_crew', result) : t('nobody'), '', '');
    bannerKey = 'result';
  } else if (phase === 'meeting' || bannerKey !== 'reveal') {
    bannerKey = '';
    $('banner').hidden = true;
  }
}

// ---------- host tools ----------
const kick = (p) => { if (confirm(t('confirm_kick', p))) send({ type: 'kick', id: p.id }); };
function renderHost() {
  const { you, players, paused, phase } = state;
  if (!you.host) { $('hostMenu').hidden = true; return; }
  $('pauseBtn').hidden = phase !== 'play' && phase !== 'meeting';
  $('pauseBtn').textContent = paused ? '▶️' : '⏸';
  $('pauseBtn').title = t(paused ? 'resume' : 'pause_btn');
  $('pauseBtn').disabled = !!paused && paused.left !== null;
  fill($('kickList'), [players, photos.size], () => players.filter((p) => p.id !== you.id).map((p) => el('li', { className: p.connected ? '' : 'off' },
    face(p.id), el('span', { className: 'grow' }, p.name), el('button', { className: 'go', textContent: t('kick'), onclick: () => kick(p) }))));
}
$('pauseBtn').onclick = () => send({ type: state.paused ? 'resume' : 'pause' });
$('menuBtn').onclick = () => { $('hostMenu').hidden = false; };
$('menuClose').onclick = () => { $('hostMenu').hidden = true; };
$('endRound').onclick = () => { if (confirm(t('confirm_end'))) { $('hostMenu').hidden = true; send({ type: 'lobby' }); } };

// ---------- test mode ----------
const TEST_ACTIONS = ['role:crew', 'role:detective', 'role:medic', 'role:bait', 'role:mole', 'die', 'revive', 'body', 'meeting', 'blackout', 'sabotage', 'watch'];
function renderTest() {
  if (!state.test) { $('testPanel').hidden = true; return; }
  fill($('testActions'), 'test', () => TEST_ACTIONS.map((a) => el('button', {
    textContent: a.startsWith('role:') ? t(`role_${a.slice(5)}`) : t(`test_${a}`),
    onclick: () => { $('testPanel').hidden = true; send({ type: 'test', action: a }); },
  })));
  fill($('testCodes'), state.test, () => state.test.map((b) => el('li', {}, el('span', { className: 'grow' }, `${b.name}${b.alive ? '' : ' ☠️'}`), el('b', {}, b.code))));
}
$('testStart').onclick = () => { if (confirm(t('confirm_test'))) send({ type: 'testStart' }); };
$('testBtn').onclick = () => { $('testPanel').hidden = false; };
$('testClose').onclick = () => { $('testPanel').hidden = true; };
$('testEnd').onclick = () => { $('testPanel').hidden = true; send({ type: 'lobby' }); };

// ---------- tasks ----------
let taskKey = null;
function closeTask() {
  taskKey = null;
  $('task').hidden = true;
  $('taskBody').replaceChildren();
}
function openTask(index) {
  closeTask();
  const task = state.you.tasks[index];
  const station = stationById(task.station);
  taskKey = index;
  const opened = Date.now();
  $('task').hidden = false;
  $('taskTitle').textContent = `${ICONS[task.kind]} ${t(`task_${task.kind}`)}`;
  $('taskRoom').textContent = roomOf(station);
  // A fresh box per task, so old timers cannot touch the new one.
  const box = el('div');
  $('taskBody').append(box);
  let solved = false;
  // A pause in the last second must not throw the solved task away.
  const report = () => {
    if (!box.isConnected) return;
    if (state.paused) setTimeout(report, 1000);
    else send({ type: 'done' });
  };
  GAMES[task.kind](box, { room: station, finish: () => {
    if (solved) return;
    solved = true;
    box.classList.add('solved');
    // The server wants a task open for at least two seconds.
    setTimeout(report, Math.max(900, 2300 - (Date.now() - opened))); // some games can be solved very fast
  } });
}

// ---------- sound ----------
let audio = null;
document.addEventListener('pointerdown', () => {
  audio ??= new (window.AudioContext || window.webkitAudioContext)();
  audio.resume();
});
function beep(freq, ms = 110, delay = 0) {
  if (!audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  const at = audio.currentTime + delay;
  osc.type = 'triangle';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.15, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + ms / 1000);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + ms / 1000);
}
const jingle = (notes) => notes.forEach((f, i) => beep(f, 180, i * 0.13));

// Sounds, vibration and the role card, triggered by what changed since the last update.
let before = null;
function effects() {
  const { you } = state;
  const now = {
    phase: state.phase, done: you.tasks.filter((x) => x.done).length, alarm: !!state.sabotage, corpse: you.corpse, alive: you.alive,
    paused: !!state.paused, counting: state.paused?.left != null, watched: you.watched, saw: you.witness?.until ?? 0,
  };
  if (before) {
    if (now.phase === 'play' && (before.phase === 'lobby' || before.phase === 'end') && !state.test) reveal();
    if (now.phase === 'meeting' && before.phase !== 'meeting') { jingle([520, 390, 520, 390]); navigator.vibrate?.([200, 100, 200]); }
    if (now.phase === 'end' && before.phase !== 'end') jingle([392, 523, 659, 784]);
    if (now.done > before.done) { jingle([660, 880, 1100]); toast(t('task_done')); }
    if (now.corpse && !before.corpse) navigator.vibrate?.([600, 200, 600]);
    if (now.phase === 'play' && before.phase === 'result' && !now.alive) toast(t('ghost'));
    if ((now.paused && !before.paused) || (now.counting && !before.counting)) navigator.vibrate?.([400, 150, 400, 150, 400]);
    if (now.watched && !before.watched) navigator.vibrate?.(200);
    if (now.saw && now.saw !== before.saw) { jingle([300, 200]); navigator.vibrate?.([300, 100, 300]); }
  }
  if (now.alarm && state.phase === 'play' && !state.paused) { beep(440, 200); beep(330, 200, 0.25); }
  before = now;
}
function reveal() {
  bannerKey = 'reveal';
  jingle([523, 659, 784]); // the same for everyone
  banner(0, '🤫', t('hold_role'), t('understood'), () => { bannerKey = ''; $('banner').hidden = true; });
  $('bannerHold').hidden = false;
}
holdButton($('bannerHold'), () => {
  const { you, players } = state;
  const others = players.filter((p) => p.role === 'mole' && p.id !== you.id).map((p) => p.name).join(', ');
  $('bannerTitle').textContent = t(`role_${you.special ?? you.role}`);
  $('bannerText').textContent = `${t(`text_${you.special ?? you.role}`)}${others ? ` (+ ${others})` : ''}`;
}, () => {
  if (bannerKey !== 'reveal') return;
  $('bannerTitle').textContent = '🤫';
  $('bannerText').textContent = t('hold_role');
});

// ---------- input ----------
async function shrink(file) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try { await img.decode(); } finally { URL.revokeObjectURL(img.src); }
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const c = el('canvas', { width: 240, height: 240 });
  c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 240, 240);
  return c.toDataURL('image/jpeg', 0.7);
}
function showPreview() {
  $('preview').hidden = !photo;
  if (photo) $('preview').src = photo;
}
$('photo').onchange = async () => {
  try { photo = await shrink($('photo').files[0]); store.setItem('mw_photo', photo); showPreview(); } catch { /* unreadable picture */ }
};
$('join').onclick = () => {
  const name = $('name').value.trim();
  if (!name) { toast(t('err_name')); return; }
  store.setItem('mw_name', name);
  send({ type: 'join', name, photo });
};
$('lang').onclick = () => { lang = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]; store.setItem('mw_lang', lang); applyLanguage(); render(); };
$('start').onclick = () => send({ type: 'start' });
$('addBot').onclick = () => send({ type: 'addBot' });
$('removeBots').onclick = () => send({ type: 'removeBots' });
$('modeFree').onclick = () => send({ type: 'settings', settings: { notes: 0 } });
$('modeNotes').onclick = () => send({ type: 'settings', settings: { notes: 1 } });
$('print').onclick = () => print();
$('enter').onclick = () => { send({ type: 'enter', code: $('code').value.trim() }); $('code').value = ''; $('code').blur(); };
$('taskCancel').onclick = () => send({ type: 'cancel' });
$('sabotage').onclick = () => send({ type: 'sabotage' });
$('blackout').onclick = () => send({ type: 'blackout' });
// The same keypad for every role. Digits show as dots and are sent after the second one.
let typed = '';
function showDots() { $('padDots').textContent = '●'.repeat(typed.length) + '○'.repeat(2 - typed.length); }
function closePad() { typed = ''; $('pad').hidden = true; }
function press(digit) {
  typed += digit;
  showDots();
  if (typed.length < 2) return;
  send({ type: 'code', code: typed });
  closePad();
}
$('padKeys').append(...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => el('button', { textContent: n, onclick: () => press(String(n)) })));
$('padBtn').onclick = () => { typed = ''; showDots(); $('pad').hidden = false; };
$('padClose').onclick = closePad;
// During a blackout the only thing left is reporting a body.
$('darkSend').onclick = () => {
  const code = $('darkCode').value.trim();
  if (code.length !== 2) return;
  send({ type: 'report', code });
  $('darkCode').value = '';
  $('darkCode').blur();
};
$('meetingBtn').onclick = () => { if (confirm(`${t('call_meeting')}?`)) send({ type: 'meeting' }); };
for (const b of document.querySelectorAll('.leave')) b.onclick = () => { if (confirm(t('confirm_leave'))) send({ type: 'leave' }); };

$('name').value = store.getItem('mw_name') || '';
showPreview();
applyLanguage();
render();
connect();
// Keeps a free web server awake while phones have the game open.
setInterval(() => { if (token) send({ type: 'hb' }); }, 30_000);
