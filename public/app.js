'use strict';
const $ = (id) => document.getElementById(id);
// ?test keeps the session per tab, so one computer can play several people.
const store = new URLSearchParams(location.search).has('test') ? sessionStorage : localStorage;
let lang = store.getItem('mw_lang') || (navigator.language.startsWith('de') ? 'de' : 'en');
let token = store.getItem('mw_token');
let photo = store.getItem('mw_photo');
let ws, state = null, floor = 0, selected = null, draft = null, reporting = false, jokerLock = false;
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
      if (state.you.host && state.phase === 'lobby' && (state.rooms.length || state.stations.length)) {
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
let moving = null;    // station being dragged

const inRoom = (s) => (r) => r.floor === s.floor && s.x >= r.x && s.x < r.x + r.w && s.y >= r.y && s.y < r.y + r.h;
const roomOf = (s, rooms = state.rooms) => rooms.findLast(inRoom(s))?.name ?? t('outside');
const stationById = (id) => state.stations.find((s) => s.id === id);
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

function drawPlan(node, floorsNode, markStation) {
  const { rooms, stations } = state;
  const floors = [...new Set([0, ...rooms.map((r) => r.floor), ...stations.map((s) => s.floor)])].sort();
  if (node.id === 'editor' && state.you.host) floors.splice(0, floors.length, 0, 1, 2);
  if (!floors.includes(floor)) floor = 0;
  fill(floorsNode, [floors, floor], () => floors.length < 2 ? [] : floors.map((f) => el('button', {
    textContent: `${t('floor')} ${f}`, className: f === floor ? 'on' : '',
    onclick: () => { floor = f; selected = picked = null; render(); },
  })));
  const items = [];
  for (const r of [...rooms.filter((r) => r.floor === floor), ...(draft ? [draft] : [])]) {
    items.push(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 0.2, class: `room ${node.id === 'editor' && r.id === selected ? 'sel' : ''}` }));
    if (r.name) items.push(svg('text', { x: r.x + 0.3, y: r.y + 1, class: 'name' }, r.name.slice(0, Math.max(3, r.w * 2))));
  }
  for (let s of stations.filter((s) => s.floor === floor)) {
    if (moving?.id === s.id) s = moving;
    items.push(svg('circle', { cx: s.x + 0.5, cy: s.y + 0.5, r: 1, class: `station ${markStation(s)}` }));
    items.push(svg('text', { x: s.x + 0.5, y: s.y + 1, class: 'icon' }, ICONS[s.task]));
  }
  node.replaceChildren(...items);
}

let dragFrom = null;
function cell(e) {
  const box = $('editor').getBoundingClientRect();
  const clamp = (v, max) => Math.min(max, Math.max(0, Math.floor(v)));
  return { x: clamp(((e.clientX - box.left) / box.width) * 20, 19), y: clamp(((e.clientY - box.top) / box.height) * 28, 27) };
}
const span = (a, b) => ({ floor, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 });
const stationAt = (c) => state.stations.findLast((s) => s.floor === floor && Math.abs(s.x - c.x) <= 1 && Math.abs(s.y - c.y) <= 1);
const nextId = (list) => Math.max(0, ...list.map((o) => o.id)) + 1;

$('editor').onpointerdown = (e) => {
  if (!state?.you.host) return;
  dragFrom = cell(e);
  if (mode === 'tasks') { const hit = stationAt(dragFrom); moving = hit ? { ...hit } : null; }
  $('editor').setPointerCapture(e.pointerId);
};
$('editor').onpointermove = (e) => {
  if (!dragFrom) return;
  if (mode === 'tasks') {
    if (moving) Object.assign(moving, cell(e));
  } else {
    const d = span(dragFrom, cell(e));
    draft = d.w > 1 || d.h > 1 ? d : null;
  }
  render();
};
$('editor').onpointerup = (e) => {
  if (!dragFrom) return;
  const end = cell(e);
  const d = span(dragFrom, end);
  const held = moving;
  dragFrom = draft = moving = null;
  if (mode === 'tasks') {
    if (held) {
      picked = held.id;
      savePlan(state.rooms, state.stations.map((s) => (s.id === held.id ? { ...s, x: end.x, y: end.y } : s)));
    } else {
      picked = nextId(state.stations);
      savePlan(state.rooms, [...state.stations, { id: picked, floor, ...end, task: brush, text: '' }]);
    }
  } else if (d.w < 2 && d.h < 2) { // a tap selects
    selected = state.rooms.findLast(inRoom({ floor, ...end }))?.id ?? null;
  } else {
    selected = nextId(state.rooms);
    savePlan([...state.rooms, { ...d, id: selected, name: `${t('room')} ${selected}` }], state.stations);
  }
  render();
};
$('editor').onpointercancel = () => { dragFrom = draft = moving = null; render(); };

const editRoom = (changes) => savePlan(state.rooms.map((r) => (r.id === selected ? { ...r, ...changes } : r)), state.stations);
const editStation = (changes) => savePlan(state.rooms, state.stations.map((s) => (s.id === picked ? { ...s, ...changes } : s)));
$('roomName').onchange = () => editRoom({ name: $('roomName').value });
$('roomDelete').onclick = () => { savePlan(state.rooms.filter((r) => r.id !== selected), state.stations); selected = null; };
$('stationTask').onchange = () => editStation({ task: $('stationTask').value });
$('stationText').onchange = () => editStation({ text: $('stationText').value });
$('stationDelete').onclick = () => { savePlan(state.rooms, state.stations.filter((s) => s.id !== picked)); picked = null; };
$('modeRooms').onclick = () => { mode = 'rooms'; picked = null; render(); };
$('modeTasks').onclick = () => { mode = 'tasks'; selected = null; render(); };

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
  if (phase !== 'play') { $('effect').hidden = true; jokerLock = false; }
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
    el('li', { className: p.connected ? '' : 'off' }, face(p.id), `${p.host ? '👑 ' : ''}${p.name}`)));
  $('editTools').hidden = !you.host;
  $('editHint').textContent = t(!you.host ? 'view_hint' : mode === 'rooms' ? 'edit_hint' : 'place_hint');
  $('editor').classList.toggle('editable', you.host);
  $('modeRooms').className = mode === 'rooms' ? 'on' : '';
  $('modeTasks').className = mode === 'tasks' ? 'on' : '';
  drawPlan($('editor'), $('lobbyFloors'), (s) => (s.id === picked ? 'sel' : ''));
  fill($('palette'), [brush, mode, you.host], () => (mode !== 'tasks' || !you.host ? [] : Object.keys(ICONS).map((k) => el('button', {
    textContent: ICONS[k], title: t(`task_${k}`), className: k === brush ? 'on' : '',
    onclick: () => { brush = k; toast(t(`task_${k}`)); render(); },
  }))));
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
  }
  $('hostOnly').hidden = !you.host;
  $('wait').hidden = you.host;
  // Built once per language; values are only written while not being edited.
  fill($('settings'), 'settings', () => Object.keys(settings).map((k) => el('label', {}, t(`set_${k}`), el('input', {
    type: 'number', id: `set_${k}`, inputMode: 'numeric',
    onchange: (e) => { send({ type: 'settings', settings: { [k]: Number(e.target.value) } }); e.target.blur(); },
  }))));
  for (const [k, v] of Object.entries(settings)) if (document.activeElement !== $(`set_${k}`)) $(`set_${k}`).value = v;
  if (you.host) {
    fill($('notes'), [state.stations, state.rooms], () => state.stations.map((s) =>
      el('li', {}, el('b', {}, s.code ?? ''), ` · ${ICONS[s.task]} ${roomOf(s)} (${t('floor')} ${s.floor})`)));
  }
}

function renderPlay() {
  const { you, players, sabotage, locked } = state;
  const mole = you.role === 'mole';
  $('role').textContent = t(`role_${you.role}`);
  $('roleText').textContent = t(you.alive ? `text_${you.role}` : 'ghost');
  $('progress').value = state.progress;
  $('percent').textContent = `${Math.round(state.progress * 100)} %`;
  $('play').className = you.role;
  const open = new Set(you.tasks.filter((x) => !x.done).map((x) => x.station));
  $('alarm').hidden = !sabotage;
  if (sabotage) $('alarm').textContent = t('alarm', { room: roomOf(stationById(sabotage.station)), s: secs(sabotage.left) });
  drawPlan($('map'), $('playFloors'), (s) => (sabotage?.station === s.id ? 'alarm-room' : locked.includes(s.id) ? 'locked' : open.has(s.id) ? 'task' : ''));
  fill($('tasks'), [you.tasks, locked, state.stations], () => you.tasks.map((x) => {
    const s = stationById(x.station);
    return el('li', { className: x.done ? 'done' : '' }, el('span', { className: 'task-icon' }, x.done ? '✅' : locked.includes(x.station) ? '🔒' : ICONS[x.kind]),
      el('span', {}, el('b', {}, roomOf(s)), el('small', {}, `${t(`task_${x.kind}`)} · ${t('floor')} ${s.floor}`)));
  }));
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
    ...(jokerLock && you.jokers.includes('lock') && !you.jokerIn ? state.stations.map((s) => el('button', {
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
function renderEffect() {
  const { you, effect } = state;
  const hit = effect && you.alive && you.role === 'crew';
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
  const { you, players } = state;
  const others = players.filter((p) => p.role === 'mole' && p.id !== you.id).map((p) => p.name).join(', ');
  bannerKey = 'reveal';
  jingle(you.role === 'mole' ? [220, 185, 147] : [523, 659, 784]);
  banner(you.id, t(`role_${you.role}`), `${t(`text_${you.role}`)}${others ? ` (+ ${others})` : ''}`, '', null);
  $('banner').className = `overlay ${you.role}`;
  setTimeout(() => { if (bannerKey === 'reveal') { bannerKey = ''; $('banner').hidden = true; } }, 4500);
}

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
