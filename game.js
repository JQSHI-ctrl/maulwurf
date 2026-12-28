'use strict';
// Rules only, no I/O. Methods take `now` (ms).
const crypto = require('node:crypto');

// The map starts as 0..20 x 0..28 and may grow this far, e.g. into the garden.
const GRID = { x0: -60, y0: -60, x1: 80, y1: 88, floors: 3 };
// Mini games a room can be given. `mix` draws a different one each time.
const GAMES = ['wires', 'card', 'download', 'rocks', 'trash', 'calibrate', 'simon', 'wipe', 'switches', 'numbers', 'slider', 'memory', 'hold',
  'pairs', 'math', 'plants', 'maze', 'colors', 'screws', 'odd', 'order',
  'safe', 'laser', 'pipes', 'radio', 'suitcase', 'shadows', 'mosquito', 'lockpick', 'tower', 'clock', 'scale'];
// `sprint` is the timed run from one room to another.
const TASKS = ['mix', ...GAMES, 'sprint', 'custom'];
// Devices can be placed like tasks.
const TOOLS = ['cams', 'vitals', 'radar'];
// The one spot where meetings are held (optional).
const MEET = 'meet';
const OUT = '~out'; // zone of everything that lies in no room
const WAY = '~way'; // "on the way", between two rooms
const TOOL_MS = 15_000;
const TOOL_RECHARGE_MS = 30_000;
// What the mole can do instead of using vents. Each joker works once per round.
const JOKERS = ['eyes', 'freeze', 'lock', 'silence', 'undo'];
const JOKER_GAP_MS = 20_000;
const SPECIALS = ['detective', 'medic', 'bait'];
const DEFAULTS = { saboteurs: 1, tasks: 4, cooldown: 30, talk: 120, sabotage: 90, sprint: 20, notes: 0 };
const LIMITS = { saboteurs: [1, 3], tasks: [1, 12], cooldown: [10, 180], talk: [30, 600], sabotage: [30, 300], sprint: [5, 90], notes: [0, 1] };
const MIN_TASK_MS = 2000;
const BLACKOUT_MS = 15_000;
const BAIT_MS = 10_000;
const CODE_LOCK_MS = 3000;
const RESUME_MS = 10_000;
const WITNESS_MS = 12_000;
const HOST_TIMEOUT_MS = 30_000;
const IDLE_MS = 5 * 60_000;

class GameError extends Error {}
const fail = (key) => { throw new GameError(key); };
const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const zoneKey = (name) => name.toLowerCase();

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class Game {
  constructor() {
    this.players = new Map();
    this.rooms = [];
    this.stations = [];
    this.settings = { ...DEFAULTS };
    this.nextId = 1;
    this.test = null;
    this.reset();
  }

  reset() {
    Object.assign(this, {
      phase: 'lobby', meeting: null, result: null, sabotage: null, sabotageAt: 0, winner: null, effect: null, silentUntil: 0, locks: new Map(),
      blackoutUntil: 0, blackoutAt: 0, sabotageLog: [], bait: null, paused: null, resumeAt: 0,
    });
  }

  all() { return [...this.players.values()]; }

  // ---------- coming and going ----------
  join(name, photo, now) {
    const clean = text(name, 16);
    if (!clean) fail('err_name');
    if (this.phase !== 'lobby') {
      const back = this.rejoin(clean, now);
      if (back) return back;
    }
    if (this.players.size >= 20) fail('err_full');
    const ok = typeof photo === 'string' && photo.length <= 40_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo);
    const p = {
      id: this.nextId++, token: crypto.randomBytes(16).toString('hex'), name: clean,
      photo: ok ? photo : null, host: this.players.size === 0, connected: true, seen: now,
    };
    this.clear(p);
    this.players.set(p.id, p);
    return p;
  }

  // Back into a running round under the same name. Who was dead stays dead.
  rejoin(name, now) {
    const all = this.all();
    const p = all.find((q) => !q.bot && !q.connected && q.name.toLowerCase() === name.toLowerCase());
    if (p) {
      Object.assign(p, { left: false, connected: true, seen: now, token: crypto.randomBytes(16).toString('hex') });
      if (!all.some((q) => q.host && !q.left)) this.passHost();
      return p;
    }
    // Everybody pressed "leave": the next newcomer starts a fresh game.
    if (all.every((q) => q.bot || q.left)) {
      this.endTest();
      this.players.clear();
      this.reset();
      return null;
    }
    return fail('err_started');
  }

  clear(p) {
    Object.assign(p, {
      role: 'crew', special: null, alive: true, known: true, tasks: [], active: null, timer: null, readyAt: 0, meetings: 1,
      jokers: [], jokerAt: 0, viewing: null, cam: null, toolAt: 0, left: false, diedAt: 0, deathRoom: null,
      room: null, lastRoom: null, status: null, code: null, lockUntil: 0, shield: false, shieldUsed: false,
      clue: null, witness: null, workUntil: 0, arriveAt: 0, heading: null,
    });
  }

  // Computer players, so one person can try the game alone.
  addBot(p, now) {
    this.host(p);
    let n = 1;
    while (this.all().some((q) => q.name === `Bot ${n}`)) n++;
    this.join(`Bot ${n}`, null, now).bot = true;
  }

  removeBots(p, now) {
    this.host(p);
    if (this.phase !== 'lobby') fail('err_started');
    for (const q of this.all()) if (q.bot) this.remove(q.id, now);
  }

  leave(id, now) {
    const p = this.players.get(id);
    if (!p) return;
    if (this.test && p.host) this.backToLobby(p);
    // During a round the seat is kept, so the player can come back.
    if (this.phase !== 'lobby' && !p.bot) {
      Object.assign(p, { left: true, connected: false, seen: now, active: null, viewing: null, cam: null, timer: null, token: crypto.randomBytes(16).toString('hex') });
      if (p.host) this.passHost();
      this.dropVote(id, now);
      return this.checkWin();
    }
    this.remove(id, now);
  }

  // Takes a player out for good.
  remove(id, now) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (this.bait?.id === id) this.bait = null;
    // Bots never stay behind on their own.
    if (this.all().every((q) => q.bot)) { this.endTest(); this.players.clear(); return this.reset(); }
    if (p.host) this.passHost();
    this.dropVote(id, now);
    this.checkWin();
  }

  // Host tool for a crashed phone.
  kick(p, id, now) {
    this.host(p);
    if (id === p.id || !this.players.has(id)) fail('err_now');
    this.remove(id, now);
  }

  dropVote(id, now) {
    if (this.phase !== 'meeting') return;
    this.meeting.votes.delete(id);
    this.countIfComplete(now);
  }

  passHost() {
    const all = this.all();
    for (const p of all) p.host = false;
    const next = all.find((p) => p.connected && !p.bot) ?? all.find((p) => !p.bot && !p.left);
    if (next) next.host = true;
  }

  host(p) { if (!p.host) fail('err_host'); }

  // ---------- house ----------
  setPlan(p, rooms, stations) {
    this.host(p);
    if (this.phase !== 'lobby') fail('err_started');
    if (!Array.isArray(rooms) || !Array.isArray(stations) || rooms.length > 60 || stations.length > 60) fail('err_plan');
    const place = (o, ids) => {
      const id = int(o?.id, 1, 1e9);
      if (ids.has(id)) fail('err_plan');
      ids.add(id);
      return { id, floor: int(o.floor, 0, GRID.floors - 1), x: int(o.x, GRID.x0, GRID.x1 - 1), y: int(o.y, GRID.y0, GRID.y1 - 1) };
    };
    const roomIds = new Set();
    this.rooms = rooms.map((r) => {
      const at = place(r, roomIds);
      return { ...at, w: int(r.w, 1, GRID.x1 - at.x), h: int(r.h, 1, GRID.y1 - at.y), name: text(r.name, 20) || '?' };
    });
    const ids = new Set();
    const codes = new Set();
    const old = new Map(this.stations.map((s) => [s.id, s]));
    this.stations = stations.map((s) => {
      const at = place(s, ids);
      // Keep a known code so the notes hanging in the house stay valid.
      let code = old.get(at.id)?.code ?? String(s.code ?? '');
      while (!/^\d{3}$/.test(code) || codes.has(code)) code = String(crypto.randomInt(100, 1000));
      codes.add(code);
      const task = TASKS.includes(s.task) || TOOLS.includes(s.task) || s.task === MEET ? s.task : 'mix';
      return { ...at, code, task, text: text(s.text, 120) };
    });
    // Only the newest meeting point counts.
    const meet = this.stations.findLast((s) => s.task === MEET);
    this.stations = this.stations.filter((s) => s.task !== MEET || s === meet);
  }

  setSettings(p, s) {
    this.host(p);
    if (this.phase !== 'lobby') fail('err_started');
    for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
      if (Number.isFinite(s?.[key])) this.settings[key] = int(s[key], lo, hi);
    }
  }

  // Rooms with the same name are one zone.
  zoneOf(s) {
    const room = this.rooms.findLast((r) => r.floor === s.floor && s.x >= r.x && s.x < r.x + r.w && s.y >= r.y && s.y < r.y + r.h);
    return room ? zoneKey(room.name) : OUT;
  }

  zones() {
    const zones = new Map();
    for (const r of this.rooms) if (!zones.has(zoneKey(r.name))) zones.set(zoneKey(r.name), r.name);
    if (this.stations.some((s) => s.task !== MEET && this.zoneOf(s) === OUT)) zones.set(OUT, '');
    return [...zones].map(([key, name]) => ({ key, name }));
  }

  zoneName(key) { return this.zones().find((z) => z.key === key)?.name ?? ''; }

  meetZone() {
    const meet = this.stations.find((s) => s.task === MEET);
    return meet ? this.zoneOf(meet) : null;
  }

  taskStations() {
    const sprintable = this.zones().length > 1;
    return this.stations.filter((s) => s.task !== MEET && !TOOLS.includes(s.task) && (s.task !== 'sprint' || sprintable));
  }

  // ---------- round ----------
  start(p, now) {
    this.host(p);
    if (this.phase !== 'lobby') fail('err_started');
    if (!this.rooms.length) fail('err_rooms');
    const stations = this.taskStations();
    if (!stations.length) fail('err_stations');
    const all = shuffle(this.all());
    if (all.length < 3) fail('err_players');
    this.reset();
    // Saboteurs must start as the minority.
    const saboteurs = Math.min(this.settings.saboteurs, Math.floor((all.length - 1) / 2));
    const specials = shuffle(SPECIALS);
    const codes = shuffle(Array.from({ length: 90 }, (_, i) => String(i + 10)));
    all.forEach((q, i) => {
      this.clear(q);
      q.role = i < saboteurs ? 'mole' : 'crew';
      q.special = q.role === 'crew' ? specials.pop() ?? null : null;
      q.code = codes[i];
      q.tasks = this.drawTasks(stations);
      q.room = q.lastRoom = this.meetZone();
      q.readyAt = now + this.settings.cooldown * 1000;
      q.jokers = q.role === 'mole' ? [...JOKERS] : [];
      q.jokerAt = q.readyAt;
    });
    this.sabotageAt = this.blackoutAt = now + this.settings.cooldown * 1000;
    this.phase = 'play';
  }

  // Every station once; rooms set to `mix` may come up again with another game.
  drawTasks(stations) {
    const bag = shuffle(GAMES);
    let next = 0;
    const make = (s) => ({ station: s.id, kind: s.task === 'mix' ? bag[next++ % bag.length] : s.task, done: false });
    const list = shuffle(stations).slice(0, this.settings.tasks).map(make);
    const repeatable = stations.filter((s) => s.task === 'mix');
    while (repeatable.length && list.length < this.settings.tasks) list.push(make(repeatable[list.length % repeatable.length]));
    return list;
  }

  playing() {
    if (this.paused) fail('err_paused');
    if (this.phase !== 'play') fail('err_now');
  }

  // A body that nobody has found yet may not do anything.
  awake(p) { if (!p.alive && p.known) fail('err_corpse'); }

  dark(p, now) { return this.phase === 'play' && now < this.blackoutUntil && p.role !== 'mole'; }

  checkin(p, key, now) {
    this.playing();
    this.awake(p);
    if (this.dark(p, now)) fail('err_dark');
    if (key !== WAY && !this.zones().some((z) => z.key === key)) fail('err_now');
    if (p.room === key) return;
    p.room = key;
    if (key !== WAY) p.lastRoom = key;
    p.active = p.viewing = p.cam = null;
  }

  // With notes: the player typed the code from the note at a station.
  enter(p, code, now) {
    this.playing();
    this.awake(p);
    const station = this.stations.find((s) => s.code === String(code));
    if (!this.settings.notes || !station || station.task === MEET) fail('err_code');
    this.checkin(p, this.zoneOf(station), now);
    this.open(p, station, now);
  }

  // Without notes: whoever is checked in to the room may start what is in it.
  use(p, stationId, now) {
    this.playing();
    const station = this.stations.find((s) => s.id === stationId);
    if (!station || this.settings.notes) fail('err_now');
    this.open(p, station, now);
  }

  open(p, station, now) {
    this.awake(p);
    if (this.dark(p, now)) fail('err_dark');
    if (station.task === MEET) fail('err_no_task');
    const zone = this.zoneOf(station);
    if (p.room !== zone) fail('err_room');
    if (this.sabotage?.station === station.id && p.alive) {
      this.sabotage = null;
      this.sabotageAt = now + this.settings.cooldown * 2000;
      return;
    }
    if (now < (this.locks.get(station.id) ?? 0)) fail('err_locked');
    if (TOOLS.includes(station.task)) {
      if (!p.alive) fail('err_now');
      p.active = null;
      if (station.task === 'cams') {
        p.viewing = null;
        p.cam = { station: station.id, zone: null };
        return;
      }
      if (now < p.toolAt) fail('err_recharge');
      p.viewing = { station: station.id, kind: station.task, until: now + TOOL_MS };
      p.toolAt = now + TOOL_MS + TOOL_RECHARGE_MS;
      return;
    }
    const index = p.tasks.findIndex((t) => t.station === station.id && !t.done);
    if (index < 0) fail('err_no_task');
    p.viewing = p.cam = null;
    if (p.tasks[index].kind === 'sprint') {
      if (p.timer?.index === index) return;
      const [dest] = shuffle(this.zones().filter((z) => z.key !== zone && z.key !== OUT));
      if (!dest) fail('err_rooms');
      const total = this.settings.sprint * 1000;
      p.timer = { index, dest: dest.key, until: now + total, total };
      return;
    }
    p.active = { index, at: now };
  }

  done(p, now) {
    this.playing();
    this.awake(p);
    if (!p.active || now - p.active.at < MIN_TASK_MS) fail('err_now');
    p.tasks[p.active.index].done = true;
    p.active = null;
    this.checkWin();
  }

  // The second half of the timed task.
  arrive(p, now) {
    this.playing();
    this.awake(p);
    if (!p.timer) fail('err_now');
    if (now > p.timer.until) { p.timer = null; fail('err_late'); }
    if (p.room !== p.timer.dest) fail('err_room');
    p.tasks[p.timer.index].done = true;
    p.timer = null;
    this.checkWin();
  }

  cancel(p) { p.active = p.viewing = p.cam = null; }

  // Which room the cameras show.
  look(p, key, now) {
    this.playing();
    if (!p.cam || !p.alive) fail('err_now');
    if (this.dark(p, now)) fail('err_dark');
    if (!this.zones().some((z) => z.key === key)) fail('err_now');
    p.cam.zone = key;
  }

  camData(p, now) {
    if (!p.cam || this.phase !== 'play' || !p.alive) return null;
    const { zone } = p.cam;
    const seen = zone && !this.dark(p, now) ? this.all().filter((q) => q !== p && q.room === zone && !q.left && (q.alive || q.known)) : [];
    return { station: p.cam.station, zone, people: seen.map((q) => ({ id: q.id, name: q.name, body: !q.alive })) };
  }

  watched(p, now) {
    if (this.phase !== 'play' || !p.room) return false;
    return this.all().some((q) => q !== p && q.alive && !q.left && q.cam?.zone === p.room && !this.dark(q, now));
  }

  toolData(p, now) {
    if (!p.viewing || p.viewing.until <= now || this.phase !== 'play' || !p.alive) return null;
    const { station, kind } = p.viewing;
    const all = this.all();
    const data = { station, kind, left: p.viewing.until - now };
    if (kind === 'vitals') data.people = all.map((q) => ({ id: q.id, name: q.name, alive: q.alive }));
    else {
      // Counts only, no names. Bodies that were not reported yet still show up.
      const count = (key) => all.filter((q) => q.known && !q.left && q.room === key).length;
      data.counts = [...this.zones().map((z) => z.key), WAY].map((key) => ({ key, n: count(key) }));
    }
    return data;
  }

  // ---------- killing, reporting, shields ----------
  // Three seconds of silence after a wrong code, so codes cannot be tried out.
  byCode(p, code, now, match, error) {
    if (now < p.lockUntil) fail('err_code_wait');
    const found = this.all().find((q) => q !== p && q.code === String(code) && match(q));
    if (!found) { p.lockUntil = now + CODE_LOCK_MS; fail(error); }
    return found;
  }

  mole(p) { if (p.role !== 'mole' || !p.alive) fail('err_now'); }

  strikeCode(p, code, now) {
    this.playing();
    this.mole(p);
    if (now < p.readyAt) fail('err_wait');
    return this.kill(p, this.byCode(p, code, now, (q) => q.alive && q.role === 'crew', 'err_wrong_code'), now);
  }

  strike(p, targetId, now) {
    this.playing();
    this.mole(p);
    const target = this.players.get(targetId);
    if (!target?.alive || target.role === 'mole') fail('err_now');
    if (now < p.readyAt) fail('err_wait');
    return this.kill(p, target, now);
  }

  // Returns a message for the mole when a shield stopped the blow.
  kill(killer, target, now) {
    killer.readyAt = now + this.settings.cooldown * 1000;
    if (target.shield) {
      target.shield = false;
      return 'err_blocked';
    }
    Object.assign(target, { alive: false, diedAt: now, deathRoom: target.room, active: null, viewing: null, cam: null, timer: null });
    for (const q of this.all()) {
      if (q.alive && q !== killer && q.cam?.zone && q.cam.zone === target.room && !this.dark(q, now)) {
        q.witness = { killer: killer.name, victim: target.name, room: this.zoneName(target.room), until: now + WITNESS_MS };
      }
    }
    if (target.special === 'bait') this.bait = { id: target.id, at: now + BAIT_MS };
    this.checkWin();
    return null;
  }

  medic(p, code, now) {
    this.playing();
    if (p.special !== 'medic' || !p.alive || p.shieldUsed) fail('err_now');
    this.byCode(p, code, now, (q) => q.alive, 'err_wrong_code').shield = true;
    p.shieldUsed = true;
  }

  reportCode(p, code, now) {
    this.playing();
    if (!p.alive) fail('err_now');
    if (now < this.silentUntil) fail('err_silent');
    this.report(p, this.byCode(p, code, now, (q) => !q.alive && q.known, 'err_not_body').id, now);
  }

  // One input for everyone, so typing a code never shows the role: the server decides what it does.
  useCode(p, code, now) {
    this.playing();
    if (!p.alive) fail('err_now');
    const q = this.all().find((o) => o !== p && o.code === String(code));
    if (q && !q.alive && q.known) { this.reportCode(p, code, now); return null; }
    if (q?.alive && p.role === 'mole' && q.role === 'crew') return this.strikeCode(p, code, now) ?? 'code_ok';
    if (q?.alive && p.special === 'medic' && !p.shieldUsed) { this.medic(p, code, now); return 'code_ok'; }
    this.byCode(p, code, now, () => false, 'err_wrong_code');
  }

  report(p, targetId, now) {
    this.playing();
    const body = this.players.get(targetId);
    if (!p.alive) fail('err_now');
    if (now < this.silentUntil) fail('err_silent');
    if (!body || body.alive || !body.known) fail('err_not_body');
    // Only the detective learns this.
    if (p.special === 'detective') {
      const from = Math.floor((now - body.diedAt) / 20_000) * 20;
      p.clue = {
        victim: body.name, from, to: from + 20, room: this.zoneName(body.deathRoom),
        sabotage: this.sabotageLog.some((l) => l.zone && l.zone === body.deathRoom && now - l.at <= 120_000),
      };
    }
    this.openMeeting(p, body, now);
  }

  callMeeting(p, now) {
    this.playing();
    if (!p.alive || p.meetings < 1 || this.sabotage) fail('err_now');
    if (now < this.blackoutUntil) fail('err_dark');
    if (now < this.silentUntil) fail('err_silent');
    p.meetings--;
    this.openMeeting(p, null, now);
  }

  openMeeting(caller, body, now, bait = false) {
    const dead = [];
    for (const q of this.all()) {
      q.status = { room: q.room, last: q.lastRoom };
      q.active = q.viewing = q.cam = q.timer = q.witness = null;
      // `known` true means "others still believe this player is alive".
      if (!q.alive && q.known) { dead.push({ id: q.id, name: q.name }); q.known = false; }
    }
    this.sabotage = this.effect = this.bait = null;
    this.silentUntil = this.blackoutUntil = 0;
    this.locks.clear();
    this.phase = 'meeting';
    this.meeting = {
      caller: caller?.name ?? null, body: body?.name ?? null, dead, until: now + this.settings.talk * 1000, votes: new Map(),
      bait: bait ? this.zoneName(body.deathRoom) : null,
    };
  }

  vote(p, targetId, now) {
    if (this.paused) fail('err_paused');
    if (this.phase !== 'meeting' || !p.alive) fail('err_now');
    if (targetId !== 0 && !this.players.get(targetId)?.alive) fail('err_now');
    this.meeting.votes.set(p.id, targetId);
    this.countIfComplete(now);
  }

  countIfComplete(now) {
    const voters = this.all().filter((q) => q.alive && q.connected);
    if (voters.every((q) => this.meeting.votes.has(q.id))) this.count(now);
  }

  count(now) {
    const tally = new Map();
    for (const choice of this.meeting.votes.values()) tally.set(choice, (tally.get(choice) ?? 0) + 1);
    const [first, second] = [...tally].sort((a, b) => b[1] - a[1]);
    const out = first && first[0] !== 0 && first[1] !== second?.[1] ? this.players.get(first[0]) : null;
    if (out) Object.assign(out, { alive: false, known: false });
    this.result = out ? { id: out.id, name: out.name, mole: out.role === 'mole' } : { id: 0 };
    this.meeting = null;
    this.phase = 'result';
    this.resumeAt = now + 8000;
  }

  // ---------- sabotage and jokers ----------
  startSabotage(p, now) {
    this.playing();
    if (p.role !== 'mole') fail('err_now');
    if (this.sabotage || now < this.sabotageAt) fail('err_wait');
    const [station] = shuffle(this.taskStations().filter((s) => s.task !== 'sprint'));
    if (!station) fail('err_now');
    this.sabotage = { station: station.id, until: now + this.settings.sabotage * 1000 };
    this.sabotageLog.push({ at: now, zone: p.room });
  }

  blackout(p, now) {
    this.playing();
    if (p.role !== 'mole') fail('err_now');
    if (now < this.blackoutAt) fail('err_wait');
    this.blackoutUntil = now + BLACKOUT_MS;
    this.blackoutAt = this.blackoutUntil + this.settings.cooldown * 2000;
    this.sabotageLog.push({ at: now, zone: p.room });
  }

  joker(p, name, stationId, now) {
    this.playing();
    if (p.role !== 'mole' || !p.alive || !p.jokers.includes(name)) fail('err_now');
    if (now < p.jokerAt) fail('err_wait');
    if (name === 'eyes' || name === 'freeze') {
      this.effect = { kind: name, until: now + (name === 'eyes' ? 8_000 : 10_000) };
    } else if (name === 'silence') {
      this.silentUntil = now + 25_000;
    } else if (name === 'lock') {
      if (!this.stations.some((s) => s.id === stationId)) fail('err_now');
      this.locks.set(stationId, now + 45_000);
      for (const q of this.all()) {
        if (q.active && q.tasks[q.active.index].station === stationId) q.active = null;
        if (q.viewing?.station === stationId) q.viewing = null;
        if (q.cam?.station === stationId) q.cam = null;
      }
    } else {
      const done = this.all().filter((q) => q.role === 'crew').flatMap((q) => q.tasks).filter((t) => t.done);
      if (!done.length) fail('err_nothing');
      shuffle(done)[0].done = false;
    }
    p.jokers = p.jokers.filter((j) => j !== name);
    p.jokerAt = now + JOKER_GAP_MS;
  }

  // ---------- pause ----------
  pause(p, now) {
    this.host(p);
    if (this.paused || (this.phase !== 'play' && this.phase !== 'meeting')) fail('err_now');
    this.paused = { at: now, until: 0 };
  }

  resume(p, now) {
    this.host(p);
    if (!this.paused || this.paused.until) fail('err_now');
    this.paused.until = now + RESUME_MS;
  }

  // Moves every clock by the length of the pause.
  shift(by, since) {
    const later = (v) => (v > since ? v + by : v); // deadlines still to come
    for (const key of ['sabotageAt', 'blackoutUntil', 'blackoutAt', 'silentUntil', 'resumeAt']) this[key] = later(this[key]);
    for (const o of [this.meeting, this.sabotage, this.effect]) if (o) o.until = later(o.until);
    if (this.bait) this.bait.at += by;
    for (const l of this.sabotageLog) l.at += by;
    for (const [id, until] of this.locks) this.locks.set(id, later(until));
    for (const q of this.all()) {
      for (const key of ['readyAt', 'jokerAt', 'toolAt', 'lockUntil', 'arriveAt', 'workUntil']) q[key] = later(q[key]);
      for (const o of [q.viewing, q.timer, q.witness]) if (o) o.until = later(o.until);
      if (q.active) q.active.at += by;
      if (q.diedAt) q.diedAt += by;
    }
  }

  // ---------- end ----------
  checkWin() {
    if (this.phase === 'lobby' || this.phase === 'end' || this.test) return;
    const all = this.all();
    const moles = all.filter((p) => p.alive && p.role === 'mole').length;
    const crew = all.filter((p) => p.alive && p.role === 'crew').length;
    const work = all.filter((p) => p.role === 'crew' && !p.left).flatMap((p) => p.tasks);
    if (!moles) this.end('crew');
    else if (moles >= crew) this.end('mole');
    else if (work.length && work.every((t) => t.done)) this.end('crew');
  }

  end(winner) {
    this.phase = 'end';
    this.winner = winner;
    this.meeting = this.sabotage = this.paused = null;
  }

  backToLobby(p) {
    this.host(p);
    this.endTest();
    this.reset();
    for (const q of this.all()) if (q.left) this.players.delete(q.id);
    for (const q of this.all()) this.clear(q);
  }

  // A permanently running server must free itself from games everybody walked away from.
  cleanUp(now) {
    const all = this.all().filter((p) => !p.bot);
    const gone = all.filter((p) => !p.connected && now - p.seen > IDLE_MS);
    if (all.length && gone.length === all.length) {
      this.endTest();
      this.players.clear();
      this.reset();
    } else if (this.phase === 'lobby') {
      for (const p of gone) this.remove(p.id, now);
    }
  }

  // ---------- test mode: one person, one big room, every task ----------
  testStart(p, now) {
    this.host(p);
    if (this.phase !== 'lobby') fail('err_started');
    if (this.all().some((q) => !q.bot && q !== p)) fail('err_test_alone');
    const before = { rooms: this.rooms, stations: this.stations, settings: { ...this.settings } };
    for (const q of this.all()) if (q.bot) this.players.delete(q.id);
    const rooms = [
      { id: 1, floor: 0, x: 1, y: 1, w: 18, h: 21, name: 'Testraum' },
      { id: 2, floor: 0, x: 6, y: 23, w: 8, h: 4, name: 'Ziel' }, // where the timed run ends
    ];
    const kinds = [...GAMES, 'sprint', 'custom', ...TOOLS, MEET];
    const stations = kinds.map((task, i) => ({ id: i + 1, floor: 0, x: 2 + (i % 8) * 2, y: 3 + Math.floor(i / 8) * 2, task, text: '' }));
    this.setPlan(p, rooms, stations);
    Object.assign(this.settings, { notes: 0, sprint: 30, cooldown: 10 });
    for (let i = 0; i < 3; i++) this.addBot(p, now);
    this.start(p, now);
    this.test = before;
    for (const q of this.all()) Object.assign(q, { role: 'crew', special: null, jokers: [], room: 'testraum', lastRoom: 'testraum', tasks: [] });
    p.tasks = this.taskStations().map((s) => ({ station: s.id, kind: s.task, done: false }));
  }

  endTest() {
    if (!this.test) return;
    const { rooms, stations, settings } = this.test;
    Object.assign(this, { rooms, stations, settings, test: null });
    for (const q of this.all()) if (q.bot) this.players.delete(q.id);
  }

  testAction(p, action, now) {
    this.host(p);
    if (!this.test || this.phase === 'lobby') fail('err_now');
    if (this.phase !== 'play') { this.phase = 'play'; this.meeting = this.result = null; }
    const bots = this.all().filter((q) => q.bot);
    const [kind, value] = String(action).split(':');
    if (kind === 'role') {
      const mole = value === 'mole';
      Object.assign(p, { role: mole ? 'mole' : 'crew', special: SPECIALS.includes(value) ? value : null, jokers: mole ? [...JOKERS] : [], jokerAt: 0, readyAt: 0, shieldUsed: false, alive: true, known: true });
      this.blackoutAt = this.sabotageAt = 0;
    } else if (kind === 'die') {
      Object.assign(p, { alive: false, known: true, diedAt: now, deathRoom: p.room, active: null, viewing: null, cam: null, timer: null });
    } else if (kind === 'revive') {
      for (const q of this.all()) Object.assign(q, { alive: true, known: true });
      for (const t of p.tasks) t.done = false;
      this.sabotage = null;
      this.blackoutUntil = 0;
    } else if (kind === 'body') {
      const bot = bots.find((q) => q.alive);
      if (bot) Object.assign(bot, { alive: false, known: true, diedAt: now - 45_000, room: p.room, deathRoom: p.room });
    } else if (kind === 'blackout') {
      this.blackoutUntil = now + BLACKOUT_MS;
    } else if (kind === 'sabotage') {
      const [station] = shuffle(this.taskStations().filter((s) => s.task !== 'sprint'));
      this.sabotage = { station: station.id, until: now + this.settings.sabotage * 1000 };
    } else if (kind === 'watch') {
      const bot = bots.find((q) => q.alive);
      if (bot) bot.cam = bot.cam ? null : { station: 0, zone: p.room };
    } else if (kind === 'meeting') {
      this.openMeeting(p, null, now);
    } else fail('err_now');
  }

  // ---------- bots ----------
  // Called once a second: bots walk, work, report and vote.
  runBots(now) {
    const all = this.all();
    const bots = all.filter((p) => p.bot);
    // In test mode the bots stand still, but they do vote.
    if (!bots.length || (this.test && this.phase !== 'meeting')) return;
    if (this.phase === 'meeting') {
      if (now < this.meeting.until - this.settings.talk * 1000 + 8000) return;
      for (const bot of bots) {
        if (this.phase !== 'meeting' || !bot.alive || this.meeting.votes.has(bot.id)) continue;
        const others = all.filter((q) => q.alive && q !== bot);
        const pick = Math.random() < 0.5 || !others.length ? 0 : others[crypto.randomInt(others.length)].id;
        this.vote(bot, pick, now);
      }
      return;
    }
    const fixer = bots.find((q) => q.alive && q.role === 'crew');
    for (const bot of bots) {
      if (this.phase !== 'play') return;
      // A body stays where it is until it has been found.
      if (!bot.alive && bot.known) continue;
      const body = all.find((q) => !q.alive && q.known);
      if (bot.alive && bot.role === 'crew' && body && body.deathRoom === bot.room && now >= this.silentUntil) {
        this.report(bot, body.id, now);
        return;
      }
      const hunting = bot.alive && bot.role === 'mole' && now >= bot.readyAt;
      const prey = hunting ? all.find((q) => q.alive && q.role === 'crew' && q.room && q.room !== WAY) : null;
      if (prey && prey.room === bot.room) { this.kill(bot, prey, now); continue; }
      const alarm = this.sabotage && bot === fixer && this.sabotage.until - now < (this.settings.sabotage - 10) * 1000
        ? this.stations.find((s) => s.id === this.sabotage.station) : null;
      const task = bot.tasks.find((t) => !t.done);
      const station = task && this.stations.find((s) => s.id === task.station);
      let goal = station ? this.zoneOf(station) : bot.room;
      if (prey) goal = prey.room;
      // Nobody came across the body for a while: go and look.
      if (bot === fixer && body && now - body.diedAt > 30_000) goal = body.deathRoom;
      if (alarm) goal = this.zoneOf(alarm);
      if (goal && bot.room !== goal) {
        if (!bot.arriveAt) Object.assign(bot, { room: WAY, heading: goal, arriveAt: now + 5000 });
        else if (now >= bot.arriveAt) Object.assign(bot, { room: bot.heading, lastRoom: bot.heading, arriveAt: 0 });
        continue;
      }
      bot.arriveAt = 0;
      if (alarm) this.open(bot, alarm, now);
      else if (station && !prey) {
        bot.workUntil ||= now + 45_000; // slow enough to leave you time to play
        if (now >= bot.workUntil) {
          task.done = true;
          bot.workUntil = 0;
          this.checkWin();
        }
      }
    }
  }

  tick(now) {
    this.cleanUp(now);
    const host = this.all().find((p) => p.host);
    if (host && !host.connected && now - host.seen > HOST_TIMEOUT_MS && this.all().some((p) => p.connected)) this.passHost();
    if (this.paused) {
      if (!this.paused.until || now < this.paused.until) return;
      this.shift(now - this.paused.at, this.paused.at);
      this.paused = null;
    }
    if (this.phase === 'play' || this.phase === 'meeting') this.runBots(now);
    if (this.phase === 'play') {
      for (const p of this.all()) if (p.timer && now > p.timer.until) p.timer = null;
      if (this.bait && now >= this.bait.at) {
        const body = this.players.get(this.bait.id);
        this.bait = null;
        if (body && !body.alive && body.known) return this.openMeeting(null, body, now, true);
      }
      if (this.sabotage && now >= this.sabotage.until && !this.test) this.end('mole');
      else if (this.sabotage && now >= this.sabotage.until) this.sabotage = null;
    } else if (this.phase === 'meeting' && now >= this.meeting.until) this.count(now);
    else if (this.phase === 'result' && now >= this.resumeAt) {
      this.phase = 'play';
      for (const p of this.all()) {
        p.readyAt = now + this.settings.cooldown * 1000;
        // Everybody just came from the meeting.
        p.room = this.meetZone() ?? p.room;
        if (p.room && p.room !== WAY) p.lastRoom = p.room;
      }
      this.sabotageAt = this.blackoutAt = now + this.settings.cooldown * 1000;
      this.checkWin();
    }
  }

  // ---------- what one player may see ----------
  // Roles, deaths, codes and hints go only to whoever is entitled to them.
  view(me, now) {
    const at = this.paused ? this.paused.at : now; // clocks stand still during a pause
    const lobby = this.phase === 'lobby';
    const over = this.phase === 'end';
    const playing = this.phase === 'play';
    const mole = me.role === 'mole';
    const left = (until) => Math.max(0, until - at);
    const crewTasks = this.all().filter((p) => p.role === 'crew' && !p.left).flatMap((p) => p.tasks);
    // In a round only the own tasks, the devices, the meeting point and a sabotage show.
    const mine = new Set(me.tasks.map((t) => t.station));
    const shown = this.stations.filter((s) => lobby || mine.has(s.id) || TOOLS.includes(s.task) || s.task === MEET || this.sabotage?.station === s.id);
    return {
      phase: this.phase,
      settings: this.settings,
      rooms: this.rooms,
      zones: this.zones(),
      stations: shown.map(({ code, ...s }) => ({ ...s, zone: this.zoneOf(s), ...(lobby && me.host && { code }) })),
      effect: playing && this.effect && this.effect.until > at ? { kind: this.effect.kind, left: this.effect.until - at } : null,
      silent: playing ? left(this.silentUntil) : 0,
      locked: [...this.locks].filter(([, until]) => until > at).map(([id]) => id),
      paused: this.paused && { left: this.paused.until ? Math.max(0, this.paused.until - now) : null },
      you: {
        id: me.id, host: me.host, role: lobby ? null : me.role, special: lobby ? null : me.special,
        alive: me.alive, corpse: playing && !me.alive && me.known, code: me.code,
        room: me.room, lastRoom: me.lastRoom,
        tasks: me.tasks, active: me.active?.index ?? null, meetings: me.meetings,
        timer: me.timer && { index: me.timer.index, dest: me.timer.dest, left: left(me.timer.until), total: me.timer.total },
        viewing: this.toolData(me, at),
        cam: this.camData(me, at),
        watched: this.watched(me, at),
        witness: me.witness && me.witness.until > at ? me.witness : null,
        clue: me.clue,
        dark: this.dark(me, at) ? left(this.blackoutUntil) : 0,
        shieldReady: me.special === 'medic' && !me.shieldUsed,
        strikeIn: mole ? left(me.readyAt) : 0,
        jokers: me.jokers,
        jokerIn: left(me.jokerAt),
        sabotageIn: mole ? left(this.sabotageAt) : 0,
        blackoutIn: mole ? left(this.blackoutAt) : 0,
        lockable: mole && !lobby ? this.taskStations().map((s) => ({ id: s.id, task: s.task, zone: this.zoneOf(s) })) : [],
      },
      players: this.all().map((p) => ({
        id: p.id, name: p.name, host: p.host, connected: p.connected, bot: !!p.bot,
        // Others learn about a death only at the next meeting.
        // `out` is what everybody has been told; the mole also knows the rest.
        alive: over || p.id === me.id || mole ? p.alive : p.known,
        out: !p.known,
        role: over || (mole && p.role === 'mole' && !lobby) ? p.role : null,
      })),
      progress: crewTasks.length ? crewTasks.filter((t) => t.done).length / crewTasks.length : 0,
      meeting: this.meeting && {
        caller: this.meeting.caller, body: this.meeting.body, bait: this.meeting.bait, dead: this.meeting.dead,
        left: left(this.meeting.until), voted: [...this.meeting.votes.keys()], mine: this.meeting.votes.get(me.id) ?? null,
        status: me.status,
      },
      result: this.phase === 'result' ? this.result : null,
      sabotage: this.sabotage && { station: this.sabotage.station, zone: this.zoneOf(this.stations.find((s) => s.id === this.sabotage.station)), left: left(this.sabotage.until) },
      winner: this.winner,
      // Only in test mode: the bots' codes, so kill, shield and report can be tried.
      test: this.test && me.host ? this.all().filter((p) => p.bot).map((p) => ({ name: p.name, code: p.code, alive: p.alive })) : null,
    };
  }
}

module.exports = { Game, GameError, GRID, TASKS, GAMES, TOOLS, JOKERS, SPECIALS, OUT, WAY };
