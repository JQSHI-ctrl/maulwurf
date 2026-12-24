'use strict';
const $ = (id) => document.getElementById(id);
// ?test keeps the session per tab, so one computer can play several people.
const store = new URLSearchParams(location.search).has('test') ? sessionStorage : localStorage;
let lang = store.getItem('mw_lang') || (navigator.language.startsWith('de') ? 'de' : 'en');
let token = store.getItem('mw_token');
let photo = store.getItem('mw_photo');
let ws, state = null, floor = 0, selected = null, reporting = false, jokerLock = false;
let wasAlive = true, bannerKey = '';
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
      snapToStation();
      render();
      effects();
    }
  };
}

// ---------- floor plan ----------
let mode = 'rooms';   // what a touch on the editor does: draw rooms or place tasks
let brush = 'mix';    // task type that gets placed next
let picked = null;    // selected station

const inRoom = (s) => (r) => r.floor === s.floor && s.x >= r.x && s.x < r.x + r.w && s.y >= r.y && s.y < r.y + r.h;
const roomOf = (s, rooms = state.rooms) => rooms.findLast(inRoom(s))?.name ?? t('outside');
const stationById = (id) => state.stations.find((s) => s.id === id);
const isTool = (s) => s.task === 'vitals' || s.task === 'radar';
const isMeet = (s) => s.task === 'meet';
const savePlan = (rooms, stations) => send({ type: 'plan', rooms, stations });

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
const describe = (kind) => t(['mix', 'custom', 'vitals', 'radar', 'hold', 'meet'].includes(kind) ? `desc_${kind}` : `how_${kind}`);

const AREA = { x0: -60, y0: -60, x1: 80, y1: 88 }; // GRID in game.js
const zoomOf = (node) => node.viewBox.baseVal.width / 20;

// Shows at least the basic 20 x 28 squares and grows with whatever leaves them.
function fit(node, rooms, stations, points = []) {
  let x0 = 0, y0 = 0, x1 = 20, y1 = 28;
  for (const [left, top, right, bottom] of [
    ...rooms.map((r) => [r.x, r.y, r.x + r.w, r.y + r.h]),
    ...stations.map((s) => [s.x, s.y, s.x + 1, s.y + 1]),
    ...points.map((p) => [p.x, p.y, p.x, p.y]),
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
  node.setAttribute('viewBox', `${x0} ${y0} ${w} ${h}`);
  node.style.setProperty('--k', w / 20);
  node.style.backgroundSize = `${100 / w}% ${100 / h}%`;
}

function drawPlan(node, floorsNode, markStation) {
  const { rooms, stations } = state;
  const floors = [...new Set([0, ...rooms.map((r) => r.floor), ...stations.map((s) => s.floor)])].sort();
  if (node.id === 'editor' && state.you.host) floors.splice(0, floors.length, 0, 1, 2);
  if (!floors.includes(floor)) floor = 0;
  fill(floorsNode, [floors, floor], () => floors.length < 2 ? [] : floors.map((f) => el('button', {
    textContent: `${t('floor')} ${f}`, className: f === floor ? 'on' : '',
    onclick: () => {
      floor = f; selected = picked = null;
      const me = Walker.position;
      if (node.id === 'editor' && me) Walker.place(f, me.x, me.y);
      render();
    },
  })));
  // Not while dragging: the map would slide away under the finger.
  if (!(node.id === 'editor' && drag)) fit(node, rooms, stations, Walker.position ? [Walker.position] : []);
  const k = zoomOf(node);
  const items = [];
  const held = (o, kinds) => (node.id === 'editor' && drag && kinds.includes(drag.kind) && drag.id === o.id ? drag.now : o);
  for (const r of rooms.filter((r) => r.floor === floor).map((r) => held(r, ['move', 'size']))) {
    items.push(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 0.2, class: `room ${node.id === 'editor' && r.id === selected ? 'sel' : ''}` }));
    if (r.name) items.push(svg('text', { x: r.x + 0.3, y: r.y + 1, class: 'name' }, r.name.slice(0, Math.max(3, r.w * 2))));
  }
  for (const s of stations.filter((s) => s.floor === floor).map((s) => held(s, ['station']))) {
    items.push(svg('circle', { cx: s.x + 0.5, cy: s.y + 0.5, r: k, class: `station ${markStation(s)}` }));
    items.push(svg('text', { x: s.x + 0.5, y: s.y + 0.5 + 0.5 * k, class: 'icon' }, ICONS[s.task]));
  }
  const sel = node.id === 'editor' && state.you.host && mode === 'rooms' && rooms.find((r) => r.id === selected && r.floor === floor);
  if (sel) {
    const r = held(sel, ['move', 'size']);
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
  if (placing) return;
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
  if (placing) {
    if (!tap) return;
    placing = false;
    Walker.place(floor, end.x, end.y);
    render();
  } else if (held?.kind === 'remove') {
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

// ---------- own location ----------
let placing = false; // the next tap on the map says where you are
let lastPos = 0;
let wake = null;

function sendPos(force) {
  const me = Walker.position;
  if (!me || (!force && Date.now() - lastPos < 1000)) return;
  lastPos = Date.now();
  send({ type: 'pos', floor: me.floor, x: me.x, y: me.y });
}
// Whoever opens a station is standing there, so the dot jumps to it.
let snapped = null;
function snapToStation() {
  const { you } = state;
  const id = you.viewing?.station ?? (you.active === null ? null : you.tasks[you.active].station);
  if (id === snapped) return;
  snapped = id;
  const s = id !== null && stationById(id);
  if (s) { Walker.place(s.floor, s.x + 0.5, s.y + 0.5); floor = s.floor; sendPos(true); }
}
let drawQueued = false;
Walker.init({
  cell: () => (state?.settings.scale ?? 50) / 100,
  changed: () => {
    sendPos(false);
    if (drawQueued) return;
    drawQueued = true; // the compass fires dozens of times a second
    setTimeout(() => { drawQueued = false; if (state?.phase === 'play') { renderMap(); renderTasks(); } else if (state?.phase === 'lobby') render(); }, 120);
  },
});
// The sensors stop when the screen goes dark.
async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* low battery or unsupported */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wake) keepAwake(); });

function renderMap() {
  const { sabotage, locked, you } = state;
  const open = new Set(you.tasks.filter((x) => !x.done).map((x) => x.station));
  drawPlan($('map'), $('playFloors'), (s) => (sabotage?.station === s.id ? 'alarm-room' : locked.includes(s.id) ? 'locked' : open.has(s.id) ? 'task' : isTool(s) ? 'tool' : isMeet(s) ? 'meet' : ''));
  drawMe($('map'));
  $('locate').textContent = t('fix_position');
  const aimed = Walker.direction !== null;
  $('locateHint').hidden = !placing && aimed;
  $('locateHint').textContent = t(placing ? 'tap_where' : 'start_hint');
  $('calibrate').hidden = aimed;
}
// Every round and every meeting ends at the meeting point, so the dot restarts there.
function goToMeet() {
  const meet = state.stations.find(isMeet);
  if (!meet) return;
  Walker.place(meet.floor, meet.x + 0.5, meet.y + 0.5);
  floor = meet.floor;
  sendPos(true);
}
const planPoint = (node, e) => {
  const box = node.getBoundingClientRect();
  const view = node.viewBox.baseVal;
  return { x: view.x + ((e.clientX - box.left) / box.width) * view.width, y: view.y + ((e.clientY - box.top) / box.height) * view.height };
};
$('locate').onclick = async () => {
  placing = true;
  keepAwake();
  renderMap();
  try { if (!(await Walker.listen())) toast(t('no_sensors')); } catch { toast(t('no_sensors')); }
};
$('map').onclick = (e) => {
  if (!placing) return;
  const { x, y } = planPoint($('map'), e);
  placing = false;
  Walker.place(floor, x, y);
  sendPos(true);
  renderMap();
};
$('calibrate').onclick = async () => {
  keepAwake();
  try {
    if (await Walker.listen()) await new Promise((r) => setTimeout(r, 800)); // first compass reading
  } catch { /* refused */ }
  if (!Walker.calibrate()) toast(t('no_sensors'));
  renderMap();
};

// ---------- walking the house while planning ----------
let corner = null; // first corner of the room that is being walked

function drawMe(node) {
  const me = Walker.position;
  if (!me || me.floor !== floor) return;
  const dir = Walker.direction;
  if (dir !== null) node.append(svg('path', { d: 'M0,-1.7 L.7,-.6 L-.7,-.6 Z', class: 'arrow', transform: `translate(${me.x} ${me.y}) rotate(${dir})` }));
  node.append(svg('circle', { cx: me.x, cy: me.y, r: 0.6, class: 'me' }));
}
function renderWalk() {
  const me = Walker.position;
  const host = state.you.host;
  $('walkStart').hidden = !host || !!me;
  $('walkTools').hidden = !host || !me;
  $('walkHint').hidden = !host;
  $('walkHint').textContent = t(!me ? 'walk_intro' : placing ? 'tap_where' : mode === 'tasks' ? 'walk_tasks' : corner ? 'walk_second' : 'walk_first');
  $('cornerBtn').hidden = mode !== 'rooms';
  $('cornerBtn').textContent = t(corner ? 'corner_second' : 'corner_first');
  $('placeHere').hidden = mode !== 'tasks';
  $('placeHere').textContent = `${ICONS[brush]} ${t('place_here')}`;
  if (corner && corner.floor === floor) $('editor').append(svg('circle', { cx: corner.x, cy: corner.y, r: 0.5, class: 'handle' }));
  drawMe($('editor'));
}
$('walkStart').onclick = async () => {
  keepAwake();
  try { if (await Walker.listen()) await new Promise((r) => setTimeout(r, 800)); } catch { /* refused */ }
  const meet = state.stations.find(isMeet);
  if (meet) Walker.place(meet.floor, meet.x + 0.5, meet.y + 0.5);
  else Walker.place(floor, 10, 14);
  if (meet) floor = meet.floor;
  if (!Walker.calibrate()) toast(t('no_sensors'));
  render();
};
$('walkFix').onclick = () => { placing = true; render(); };
$('walkStop').onclick = () => { Walker.reset(); corner = null; placing = false; render(); };
$('cornerBtn').onclick = () => {
  const me = Walker.position;
  const here = { floor, x: Math.round(me.x), y: Math.round(me.y) };
  if (!corner || corner.floor !== floor) corner = here;
  else {
    const w = clamp(Math.abs(here.x - corner.x), 2, 80), h = clamp(Math.abs(here.y - corner.y), 2, 88);
    const x = clamp(Math.min(here.x, corner.x), AREA.x0, AREA.x1 - w), y = clamp(Math.min(here.y, corner.y), AREA.y0, AREA.y1 - h);
    corner = null;
    selected = nextId(state.rooms);
    changePlan([...state.rooms, { id: selected, floor, x, y, w, h, name: `${t('room')} ${selected}` }], state.stations);
  }
  render();
};
$('placeHere').onclick = () => {
  const me = Walker.position;
  picked = nextId(state.stations);
  changePlan(state.rooms, [...state.stations, { id: picked, floor, x: clamp(Math.floor(me.x), AREA.x0, AREA.x1 - 1), y: clamp(Math.floor(me.y), AREA.y0, AREA.y1 - 1), task: brush, text: '' }]);
};

// ---------- opening by being close ----------
const REACH_M = 1;
function isNear(s) {
  const me = Walker.position;
  if (!me || me.floor !== s.floor) return false;
  return Math.hypot(s.x + 0.5 - me.x, s.y + 0.5 - me.y) * ((state.settings.scale ?? 50) / 100) <= REACH_M;
}
function useStation(id) {
  sendPos(true);
  send({ type: 'use', station: id });
}
const withNotes = () => !!state.settings.notes;
const openButton = (s, label) => el('button', {
  className: isNear(s) ? 'go primary' : 'go', textContent: label ?? t(isNear(s) ? 'open' : 'open_anyway'), onclick: () => useStation(s.id),
});
// The list is rebuilt only when something on it changes, also while walking.
function renderTasks() {
  const { you, locked, sabotage, stations } = state;
  const near = stations.filter(isNear).map((s) => s.id);
  fill($('tasks'), [you.tasks, locked, stations, state.rooms, near, withNotes()], () => you.tasks.map((x) => {
    const s = stationById(x.station);
    return el('li', { className: x.done ? 'done' : near.includes(s.id) ? 'near' : '' }, el('span', { className: 'task-icon' }, x.done ? '✅' : locked.includes(x.station) ? '🔒' : ICONS[x.kind]),
      el('span', { className: 'grow' }, el('b', {}, roomOf(s)), el('small', {}, `${t(`task_${x.kind}`)} · ${t('floor')} ${s.floor}`)),
      ...(x.done || locked.includes(x.station) || withNotes() ? [] : [openButton(s)]));
  }));
  fill($('devices'), [stations, state.rooms, locked, near, you.alive], () => stations.filter(isTool).map((s) =>
    el('li', { className: near.includes(s.id) ? 'near' : '' }, el('span', { className: 'task-icon' }, locked.includes(s.id) ? '🔒' : ICONS[s.task]),
      el('span', { className: 'grow' }, el('b', {}, roomOf(s)), el('small', {}, `${t(`task_${s.task}`)} · ${t('floor')} ${s.floor}`)),
      ...(you.alive && !locked.includes(s.id) && !withNotes() ? [openButton(s)] : []))));
  const broken = you.alive && sabotage && !withNotes() && stationById(sabotage.station);
  fill($('fix'), [broken?.id, near], () => (broken ? [openButton(broken, t(isNear(broken) ? 'repair' : 'repair_anyway'))] : []));
  renderAction(broken);
}

// Standing at a spot puts its button at the bottom of the screen, wherever you have scrolled.
function renderAction(broken) {
  const { you, locked, stations } = state;
  const here = withNotes() ? [] : stations.filter((s) => !isMeet(s) && isNear(s));
  const mine = (s) => you.tasks.find((x) => x.station === s.id && !x.done);
  const spot = here.find((s) => s.id === broken?.id) ?? here.find((s) => mine(s) && !locked.includes(s.id))
    ?? here.find((s) => isTool(s) && you.alive && !locked.includes(s.id));
  const note = spot || !here.length ? null : here.some((s) => locked.includes(s.id)) ? 'locked_here' : 'no_task_here';
  fill($('action'), [spot?.id, note, broken?.id, mine(spot ?? {})?.kind], () => {
    if (note) return [el('p', { textContent: t(note) })];
    if (!spot) return [];
    const kind = mine(spot)?.kind ?? spot.task;
    const label = spot.id === broken?.id ? t('repair') : `${ICONS[kind]} ${t(`task_${kind}`)}: ${t('open')}`;
    return [openButton(spot, label)];
  });
}

// ---------- devices ----------
let toolFloor = 0;
function renderTool() {
  const tool = state.you.viewing;
  $('tool').hidden = !tool;
  if (!tool) { $('toolBody').dataset.key = ''; return; }
  $('toolTitle').textContent = `${ICONS[tool.kind]} ${t(`task_${tool.kind}`)}`;
  $('toolLeft').textContent = secs(tool.left);
  if (tool.kind === 'vitals') {
    fill($('toolBody'), tool.people, () => tool.people.map((p) => el('div', { className: `vital ${p.alive ? '' : 'flat'}` },
      face(p.id), el('b', {}, p.name), el('span', { className: 'pulse' }, el('i')), el('span', {}, p.alive ? '❤️' : '💀'))));
    return;
  }
  fill($('toolBody'), [tool.dots, tool.unknown, toolFloor], () => {
    const plan = svg('svg', { viewBox: '0 0 20 28', class: 'plan' });
    for (const r of state.rooms.filter((r) => r.floor === toolFloor)) {
      plan.append(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 0.2, class: 'room' }),
        svg('text', { x: r.x + 0.3, y: r.y + 1, class: 'name' }, r.name));
    }
    for (const d of tool.dots.filter((d) => d.floor === toolFloor)) plan.append(svg('circle', { cx: d.x, cy: d.y, r: 0.7, class: d.you ? 'me' : 'dot' }));
    fit(plan, state.rooms, [], tool.dots);
    const floors = [...new Set([0, ...state.rooms.map((r) => r.floor), ...tool.dots.map((d) => d.floor)])].sort();
    return [
      ...(floors.length > 1 ? [el('div', { className: 'floors' }, ...floors.map((f) => el('button', {
        textContent: `${t('floor')} ${f}`, className: f === toolFloor ? 'on' : '', onclick: () => { toolFloor = f; renderTool(); },
      })))] : []),
      plan, el('p', { className: 'hint' }, tool.unknown ? t('radar_unknown', { n: tool.unknown }) : ''),
    ];
  });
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
function applyLanguage() {
  document.documentElement.lang = lang;
  $('lang').textContent = lang === 'de' ? 'EN' : 'DE';
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
  for (const n of document.querySelectorAll('[data-ph]')) n.placeholder = t(n.dataset.ph);
  fill($('stationTask'), 'tasks', () => Object.keys(ICONS)
    .map((k) => el('option', { value: k, textContent: `${ICONS[k]} ${t(`task_${k}`)}` })));
}

function render() {
  const phase = state?.phase;
  $('home').hidden = !!state;
  $('lobby').hidden = phase !== 'lobby';
  $('play').hidden = !state || phase === 'lobby';
  $('meeting').hidden = phase !== 'meeting';
  if (phase !== 'play') { $('effect').hidden = true; $('tool').hidden = true; jokerLock = false; closeDrawer(); }
  if (!state || phase === 'end') { Walker.reset(); placing = false; corner = null; }
  if (!state || phase !== 'play') closeTask();
  if (!state) { $('banner').hidden = true; return; }
  if (phase === 'lobby') { renderLobby(); wasAlive = true; bannerKey = ''; $('banner').hidden = true; return; }
  renderPlay();
  if (phase === 'meeting') renderMeeting();
  renderBanner();
}

function renderLobby() {
  const { you, players, settings } = state;
  fill($('players'), [players, photos.size], () => players.map((p) =>
    el('li', { className: p.connected ? '' : 'off' }, face(p.id), `${p.host ? '👑 ' : p.bot ? '🤖 ' : ''}${p.name}`)));
  $('editTools').hidden = !you.host;
  $('editHint').textContent = t(!you.host ? 'view_hint' : mode === 'rooms' ? 'edit_hint' : 'place_hint');
  $('editor').classList.toggle('editable', you.host);
  $('modeRooms').className = mode === 'rooms' ? 'on' : '';
  $('modeTasks').className = mode === 'tasks' ? 'on' : '';
  drawPlan($('editor'), $('lobbyFloors'), (s) => (s.id === picked ? 'sel' : isMeet(s) ? 'meet' : ''));
  renderWalk();
  $('addRoom').hidden = !you.host || mode !== 'rooms';
  $('palette').hidden = !you.host || mode !== 'tasks';
  fill($('palette'), [brush, mode, you.host], () => Object.keys(ICONS).map((k) => el('button', {
    className: k === brush ? 'on' : '', onclick: () => { brush = k; render(); },
  }, el('span', { className: 'task-icon' }, ICONS[k]), el('span', {}, el('b', {}, t(`task_${k}`)), el('small', {}, describe(k))))));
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
  const { you, players, sabotage, locked } = state;
  const mole = you.role === 'mole';
  $('secretRole').textContent = t(`role_${you.role}`);
  $('secretText').textContent = t(you.alive ? `text_${you.role}` : 'ghost');
  $('roleText').textContent = t(you.alive ? 'play_hint' : 'ghost');
  $('progress').value = state.progress;
  $('percent').textContent = `${Math.round(state.progress * 100)} %`;
  $('alarm').hidden = !sabotage;
  if (sabotage) $('alarm').textContent = t('alarm', { room: roomOf(stationById(sabotage.station)), s: secs(sabotage.left) });
  renderMap();
  renderTasks();
  renderTool();
  $('codebar').hidden = !withNotes();
  if (you.alive) $('roleText').textContent = t(withNotes() ? 'play_hint_notes' : 'play_hint');
  $('moleBox').hidden = !mole || !you.alive;
  const targets = players.filter((p) => p.alive && p.id !== you.id && p.role !== 'mole');
  fill($('targets'), [targets.map((p) => p.id), secs(you.strikeIn)], () => targets.map((p) => el('button', {
    textContent: you.strikeIn ? `${p.name} (${secs(you.strikeIn)})` : p.name, disabled: you.strikeIn > 0,
    onclick: () => { if (confirm(`${p.name}?`)) send({ type: 'strike', id: p.id }); },
  })));
  $('sabotage').textContent = you.sabotageIn ? t('sabotage_wait', { s: secs(you.sabotageIn) }) : t('sabotage');
  $('sabotage').disabled = you.sabotageIn > 0 || !!sabotage;
  fill($('jokers'), [you.jokers, secs(you.jokerIn), jokerLock, state.stations, state.rooms], () => [
    ...you.jokers.map((j) => el('button', {
      disabled: you.jokerIn > 0,
      onclick: () => {
        if (j === 'lock') { jokerLock = !jokerLock; render(); } else send({ type: 'joker', name: j });
      },
    }, el('b', {}, `${t(`joker_${j}`)}${you.jokerIn ? ` (${secs(you.jokerIn)})` : ''}`), el('small', {}, t(`joker_${j}_info`)))),
    ...(jokerLock && you.jokers.includes('lock') && !you.jokerIn ? state.stations.filter((s) => !isMeet(s)).map((s) => el('button', {
      className: 'pick', textContent: `🔒 ${ICONS[s.task]} ${roomOf(s)}`,
      onclick: () => { jokerLock = false; send({ type: 'joker', name: 'lock', station: s.id }); },
    })) : []),
  ]);
  renderEffect();
  $('report').hidden = !you.alive;
  $('report').disabled = state.silent > 0;
  const others = reporting && you.alive ? players.filter((p) => p.id !== you.id && !p.out) : [];
  fill($('bodies'), others.map((p) => p.id), () => others.length ? [el('b', {}, t('who')), ...others.map((p) => el('button', {
    textContent: p.name, onclick: () => { reporting = false; send({ type: 'report', id: p.id }); },
  }))] : []);
  $('meetingBtn').hidden = !you.alive || !you.meetings;
  $('meetingBtn').disabled = !!sabotage || state.silent > 0;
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

function renderMeeting() {
  const { you, players, meeting } = state;
  reporting = false;
  $('meetingTitle').textContent = t('meeting');
  $('meetingInfo').textContent = `${t(meeting.body ? 'found' : 'called', meeting)} ${t('gather', { s: secs(meeting.left) })}`;
  fill($('ballot'), [players, meeting.voted, meeting.mine, you.alive, photos.size], () => [
    ...players.filter((p) => p.alive).map((p) => el('button', {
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
  } else if (phase === 'result') {
    wasAlive = you.alive;
    banner(result.id, result.id ? t(result.mole ? 'out_mole' : 'out_crew', result) : t('nobody'), '', '');
    bannerKey = 'result';
  } else if (phase === 'meeting') {
    bannerKey = '';
    wasAlive = you.alive;
    $('banner').hidden = true;
  } else {
    if (wasAlive && !you.alive) {
      wasAlive = false;
      bannerKey = 'struck';
      navigator.vibrate?.(600);
      banner(you.id, t('struck'), t('struck_text'), t('close'), () => { bannerKey = ''; $('banner').hidden = true; });
    }
    if (bannerKey !== 'struck' && bannerKey !== 'reveal') $('banner').hidden = true;
  }
}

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
  $('task').hidden = false;
  $('taskTitle').textContent = `${ICONS[task.kind]} ${t(`task_${task.kind}`)}`;
  $('taskRoom').textContent = roomOf(station);
  // A fresh box per task, so old timers cannot touch the new one.
  const box = el('div');
  $('taskBody').append(box);
  let solved = false;
  GAMES[task.kind](box, { room: station, finish: () => {
    if (solved) return;
    solved = true;
    box.classList.add('solved');
    // The server wants a task open for at least two seconds.
    setTimeout(() => { if (box.isConnected) send({ type: 'done' }); }, 900);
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

// Sounds and the role card, triggered by what changed since the last update.
let before = null;
function effects() {
  if (state.phase === 'play' && (before?.phase !== 'play' && (before || !Walker.position))) goToMeet();
  const now = { phase: state.phase, done: state.you.tasks.filter((x) => x.done).length, alarm: !!state.sabotage };
  if (before) {
    if (now.phase === 'play' && (before.phase === 'lobby' || before.phase === 'end')) reveal();
    if (now.phase === 'meeting' && before.phase !== 'meeting') { jingle([520, 390, 520, 390]); navigator.vibrate?.([200, 100, 200]); }
    if (now.phase === 'end' && before.phase !== 'end') jingle([392, 523, 659, 784]);
    if (now.done > before.done) { jingle([660, 880, 1100]); toast(t('task_done')); }
  }
  if (now.alarm && state.phase === 'play') { beep(440, 200); beep(330, 200, 0.25); }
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
  $('bannerTitle').textContent = t(`role_${you.role}`);
  $('bannerText').textContent = `${t(`text_${you.role}`)}${others ? ` (+ ${others})` : ''}`;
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
$('lang').onclick = () => { lang = lang === 'de' ? 'en' : 'de'; store.setItem('mw_lang', lang); applyLanguage(); render(); };
$('start').onclick = () => send({ type: 'start' });
$('addBot').onclick = () => send({ type: 'addBot' });
$('removeBots').onclick = () => send({ type: 'removeBots' });
$('modeFree').onclick = () => send({ type: 'settings', settings: { notes: 0 } });
$('modeNotes').onclick = () => send({ type: 'settings', settings: { notes: 1 } });
$('print').onclick = () => print();
$('enter').onclick = () => { send({ type: 'enter', code: $('code').value.trim() }); $('code').value = ''; $('code').blur(); };
$('taskCancel').onclick = () => send({ type: 'cancel' });
$('sabotage').onclick = () => send({ type: 'sabotage' });
$('report').onclick = () => { reporting = !reporting; render(); };
$('meetingBtn').onclick = () => { if (confirm(`${t('call_meeting')}?`)) send({ type: 'meeting' }); };
for (const b of document.querySelectorAll('.leave')) b.onclick = () => { if (confirm(t('confirm_leave'))) send({ type: 'leave' }); };

$('name').value = store.getItem('mw_name') || '';
showPreview();
applyLanguage();
render();
connect();
// Keeps a free web server awake while phones have the game open.
setInterval(() => { if (token) send({ type: 'hb' }); }, 30_000);
