'use strict';
const $ = (id) => document.getElementById(id);
// ?test keeps the session per tab, so one computer can play several people.
const store = new URLSearchParams(location.search).has('test') ? sessionStorage : localStorage;
let lang = store.getItem('mw_lang') || (navigator.language.startsWith('de') ? 'de' : 'en');
let token = store.getItem('mw_token');
let photo = store.getItem('mw_photo');
let ws, state = null, floor = 0, selected = null, draft = null, reporting = false, taskRoom = null;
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
      if (first && state.you.host && state.phase === 'lobby' && !state.rooms.length) {
        const saved = JSON.parse(store.getItem('mw_plan') || '[]');
        if (saved.length) send({ type: 'plan', rooms: saved });
      }
      if (state.you.host && state.phase === 'lobby' && state.rooms.length) store.setItem('mw_plan', JSON.stringify(state.rooms));
      render();
    }
  };
}

// ---------- floor plan ----------
function drawPlan(node, floorsNode, rooms, mark) {
  const floors = [...new Set([0, ...rooms.map((r) => r.floor)])];
  if (node.id === 'editor' && state.you.host) floors.splice(0, floors.length, 0, 1, 2);
  if (!floors.includes(floor)) floor = 0;
  fill(floorsNode, [floors, floor], () => floors.length < 2 ? [] : floors.map((f) => el('button', {
    textContent: `${t('floor')} ${f}`, className: f === floor ? 'on' : '',
    onclick: () => { floor = f; selected = null; render(); },
  })));
  const items = [];
  for (const r of [...rooms.filter((r) => r.floor === floor), ...(draft ? [draft] : [])]) {
    items.push(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 0.2, class: `room ${mark(r)}` }));
    if (r.name) items.push(svg('text', { x: r.x + r.w / 2, y: r.y + r.h / 2 + 0.3 }, r.name.slice(0, Math.max(3, r.w * 2))));
  }
  node.replaceChildren(...items);
}

const savePlan = (rooms) => send({ type: 'plan', rooms });
let dragFrom = null;
function cell(e) {
  const box = $('editor').getBoundingClientRect();
  const clamp = (v, max) => Math.min(max, Math.max(0, Math.floor(v)));
  return { x: clamp(((e.clientX - box.left) / box.width) * 20, 19), y: clamp(((e.clientY - box.top) / box.height) * 28, 27) };
}
const span = (a, b) => ({ floor, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 });
$('editor').onpointerdown = (e) => {
  if (!state?.you.host) return;
  dragFrom = cell(e);
  $('editor').setPointerCapture(e.pointerId);
};
$('editor').onpointermove = (e) => {
  if (!dragFrom) return;
  const d = span(dragFrom, cell(e));
  draft = d.w > 1 || d.h > 1 ? d : null;
  render();
};
$('editor').onpointerup = (e) => {
  if (!dragFrom) return;
  const d = span(dragFrom, cell(e));
  dragFrom = draft = null;
  if (d.w < 2 && d.h < 2) { // a tap selects
    const hit = state.rooms.findLast((r) => r.floor === floor && d.x >= r.x && d.x < r.x + r.w && d.y >= r.y && d.y < r.y + r.h);
    selected = hit?.id ?? null;
  } else {
    const id = Math.max(0, ...state.rooms.map((r) => r.id)) + 1;
    const kinds = ['numbers', 'wires', 'slider', 'memory', 'hold'];
    selected = id;
    savePlan([...state.rooms, { ...d, id, name: `${t('room')} ${id}`, task: kinds[(id - 1) % kinds.length], text: '' }]);
  }
  render();
};
$('editor').onpointercancel = () => { dragFrom = draft = null; render(); };
const editRoom = (changes) => savePlan(state.rooms.map((r) => (r.id === selected ? { ...r, ...changes } : r)));
$('roomName').onchange = () => editRoom({ name: $('roomName').value });
$('roomTask').onchange = () => editRoom({ task: $('roomTask').value });
$('roomText').onchange = () => editRoom({ text: $('roomText').value });
$('roomDelete').onclick = () => { savePlan(state.rooms.filter((r) => r.id !== selected)); selected = null; };

// ---------- screens ----------
function applyLanguage() {
  document.documentElement.lang = lang;
  $('lang').textContent = lang === 'de' ? 'EN' : 'DE';
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
  for (const n of document.querySelectorAll('[data-ph]')) n.placeholder = t(n.dataset.ph);
  fill($('roomTask'), 'tasks', () => ['none', 'numbers', 'wires', 'slider', 'memory', 'hold', 'custom']
    .map((k) => el('option', { value: k, textContent: t(`task_${k}`) })));
}

function render() {
  const phase = state?.phase;
  $('home').hidden = !!state;
  $('lobby').hidden = phase !== 'lobby';
  $('play').hidden = !state || phase === 'lobby';
  $('meeting').hidden = phase !== 'meeting';
  if (!state || phase !== 'play') closeTask();
  if (!state) { $('banner').hidden = true; return; }
  if (phase === 'lobby') { renderLobby(); wasAlive = true; bannerKey = ''; $('banner').hidden = true; return; }
  renderPlay();
  if (phase === 'meeting') renderMeeting();
  renderBanner();
}

function renderLobby() {
  const { you, players, rooms, settings } = state;
  fill($('players'), [players, photos.size], () => players.map((p) =>
    el('li', { className: p.connected ? '' : 'off' }, face(p.id), `${p.host ? '👑 ' : ''}${p.name}`)));
  $('editHint').textContent = t(you.host ? 'edit_hint' : 'view_hint');
  $('editor').classList.toggle('editable', you.host);
  drawPlan($('editor'), $('lobbyFloors'), rooms, (r) => `${r.task !== 'none' ? 'task' : ''} ${r.id === selected ? 'sel' : ''}`);
  const room = you.host && rooms.find((r) => r.id === selected);
  $('roomPanel').hidden = !room;
  if (room) {
    for (const [id, value] of [['roomName', room.name], ['roomTask', room.task], ['roomText', room.text]]) {
      if (document.activeElement !== $(id)) $(id).value = value;
    }
    $('roomText').hidden = room.task !== 'custom';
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
    fill($('notes'), rooms, () => rooms.filter((r) => r.task !== 'none').map((r) =>
      el('li', {}, el('b', {}, r.code ?? ''), ` · ${r.name}`)));
  }
}

function renderPlay() {
  const { you, players, rooms, sabotage } = state;
  const mole = you.role === 'mole';
  $('role').textContent = t(`role_${you.role}`);
  $('roleText').textContent = t(you.alive ? `text_${you.role}` : 'ghost');
  $('progress').value = state.progress;
  const open = new Set(you.tasks.filter((x) => !x.done).map((x) => x.room));
  const name = (id) => rooms.find((r) => r.id === id)?.name;
  $('alarm').hidden = !sabotage;
  if (sabotage) $('alarm').textContent = t('alarm', { room: name(sabotage.room), s: secs(sabotage.left) });
  drawPlan($('map'), $('playFloors'), rooms, (r) => (sabotage?.room === r.id ? 'alarm-room' : open.has(r.id) ? 'task' : ''));
  fill($('tasks'), you.tasks, () => you.tasks.map((x) => {
    const r = rooms.find((q) => q.id === x.room);
    return el('li', { className: x.done ? 'done' : '' }, `${x.done ? '✅' : '🔸'} ${r.name} (${t('floor')} ${r.floor}) · ${t(`task_${r.task}`)}`);
  }));
  $('moleBox').hidden = !mole || !you.alive;
  const targets = players.filter((p) => p.alive && p.id !== you.id && p.role !== 'mole');
  fill($('targets'), [targets.map((p) => p.id), secs(you.strikeIn)], () => targets.map((p) => el('button', {
    textContent: you.strikeIn ? `${p.name} (${secs(you.strikeIn)})` : p.name, disabled: you.strikeIn > 0,
    onclick: () => { if (confirm(`${p.name}?`)) send({ type: 'strike', id: p.id }); },
  })));
  $('sabotage').textContent = you.sabotageIn ? t('sabotage_wait', { s: secs(you.sabotageIn) }) : t('sabotage');
  $('sabotage').disabled = you.sabotageIn > 0 || !!sabotage;
  $('report').hidden = !you.alive;
  const others = reporting && you.alive ? players.filter((p) => p.id !== you.id && !p.out) : [];
  fill($('bodies'), others.map((p) => p.id), () => others.length ? [el('b', {}, t('who')), ...others.map((p) => el('button', {
    textContent: p.name, onclick: () => { reporting = false; send({ type: 'report', id: p.id }); },
  }))] : []);
  $('meetingBtn').hidden = !you.alive || !you.meetings;
  $('meetingBtn').disabled = !!sabotage;
  if (you.active && you.active !== taskRoom) openTask(rooms.find((r) => r.id === you.active));
  if (!you.active) closeTask();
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
    if (bannerKey !== 'struck') $('banner').hidden = true;
  }
}

// ---------- tasks ----------
function closeTask() {
  taskRoom = null;
  $('task').hidden = true;
  $('taskBody').replaceChildren();
}
const finish = () => setTimeout(() => send({ type: 'done' }), 300);
const random = (n) => Math.floor(Math.random() * n);
const mixed = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
const GAMES = {
  numbers(box) {
    let next = 1;
    box.append(el('p', {}, t('how_numbers')), el('div', { className: 'pad' }, ...mixed([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).map((n) =>
      el('button', { textContent: n, onclick: (e) => {
        if (n !== next) return;
        e.target.disabled = true;
        if (next++ === 12) finish();
      } }))));
  },
  wires(box) {
    const colours = ['#e5484d', '#3e8ef7', '#4cc38a', '#f5d90a', '#c46ef2'];
    let pick = null, solved = 0;
    const make = (c, side) => el('button', { textContent: '━━', style: `background:${c};color:#111`, onclick: (e) => {
      const b = e.currentTarget;
      if (side === 0) { pick?.b.classList.remove('on'); pick = { c, b }; b.classList.add('on'); return; }
      if (pick?.c !== c) return;
      b.disabled = pick.b.disabled = true;
      pick.b.classList.remove('on');
      pick = null;
      if (++solved === colours.length) finish();
    } });
    const left = mixed(colours), right = mixed(colours);
    box.append(el('p', {}, t('how_wires')), el('div', { className: 'wires' }, ...left.flatMap((c, i) => [make(c, 0), make(right[i], 1)])));
  },
  slider(box) {
    const goal = 10 + random(81);
    const value = el('h1', {}, '0');
    const range = el('input', { type: 'range', min: 0, max: 100, value: 0, oninput: () => { value.textContent = range.value; } });
    box.append(el('p', {}, t('how_slider', { n: goal })), value, range,
      el('button', { textContent: t('ok'), onclick: () => { if (Number(range.value) === goal) finish(); } }));
  },
  memory(box) {
    const code = String(10000 + random(90000));
    box.append(el('p', {}, t('how_memory')), el('h1', {}, code));
    setTimeout(() => {
      if (!box.isConnected || !box.childNodes.length) return;
      const input = el('input', { inputMode: 'numeric', maxLength: 5, oninput: () => { if (input.value === code) finish(); } });
      box.replaceChildren(el('p', {}, t('how_memory2')), input);
    }, 3000);
  },
  hold(box) {
    let timer = null;
    const stop = () => { clearTimeout(timer); b.classList.remove('primary'); };
    const b = el('button', { className: 'hold', textContent: t('hold'), oncontextmenu: (e) => e.preventDefault(),
      onpointerdown: () => { b.classList.add('primary'); timer = setTimeout(finish, 6000); },
      onpointerup: stop, onpointerleave: stop, onpointercancel: stop });
    box.append(el('p', {}, t('how_hold')), b);
  },
  custom(box, room) {
    box.append(el('h3', {}, room.text || t('task_custom')), el('button', { className: 'primary', textContent: t('how_custom'), onclick: finish }));
  },
};
function openTask(room) {
  closeTask();
  taskRoom = room.id;
  $('task').hidden = false;
  $('taskTitle').textContent = room.name;
  // A fresh box per task, so old timers cannot touch the new one.
  const box = el('div');
  $('taskBody').append(box);
  GAMES[room.task](box, room);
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
