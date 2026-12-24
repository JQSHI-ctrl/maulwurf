'use strict';
// Rules only, no I/O. Methods take `now` (ms).
const crypto = require('node:crypto');

// The map starts as 0..20 x 0..28 and may grow this far, e.g. into the garden.
const GRID = { x0: -60, y0: -60, x1: 80, y1: 88, floors: 3 };
// Mini games a room can be given. `mix` draws a different one each time.
const GAMES = ['wires', 'card', 'download', 'rocks', 'trash', 'calibrate', 'simon', 'wipe', 'switches', 'numbers', 'slider', 'memory', 'hold',
  'pairs', 'math', 'plants', 'maze', 'colors', 'screws', 'odd', 'order'];
const TASKS = ['mix', ...GAMES, 'custom'];
// Devices can be placed like tasks: who is alive, and where everybody is.
const TOOLS = ['vitals', 'radar'];
// The one spot where every round starts and where meetings are held.
const MEET = 'meet';
const TOOL_MS = 15_000;
const TOOL_RECHARGE_MS = 30_000;
// What the mole can do instead of using vents. Each joker works once per round.
const JOKERS = ['eyes', 'freeze', 'lock', 'silence', 'undo'];
const JOKER_GAP_MS = 20_000;
const DEFAULTS = { saboteurs: 1, tasks: 4, cooldown: 30, talk: 120, sabotage: 90, scale: 50, notes: 0 };
const LIMITS = { saboteurs: [1, 3], tasks: [1, 12], cooldown: [10, 180], talk: [30, 600], sabotage: [30, 300], scale: [20, 200], notes: [0, 1] };
const MIN_TASK_MS = 2000;
const HOST_TIMEOUT_MS = 30_000;
const IDLE_MS = 5 * 60_000;

class GameError extends Error {}
const fail = (key) => { throw new GameError(key); };
const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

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
    this.reset();
  }

  reset() {
    Object.assign(this, { phase: 'lobby', meeting: null, result: null, sabotage: null, sabotageAt: 0, winner: null, effect: null, silentUntil: 0, locks: new Map() });
  }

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

  // Back into a running round under the same name. Who was dead stays a ghost.
  rejoin(name, now) {
    const all = [...this.players.values()];
    const p = all.find((q) => !q.bot && !q.connected && q.name.toLowerCase() === name.toLowerCase());
    if (p) {
      Object.assign(p, { left: false, connected: true, seen: now, token: crypto.randomBytes(16).toString('hex') });
      if (!all.some((q) => q.host && !q.left)) this.passHost();
      return p;
    }
    // Everybody pressed "leave": the next newcomer starts a fresh game.
    if (all.every((q) => q.bot || q.left)) {
      this.players.clear();
      this.reset();
      return null;
    }
    return fail('err_started');
  }

  clear(p) {
    Object.assign(p, { role: 'crew', alive: true, known: true, tasks: [], active: null, readyAt: 0, meetings: 1, jokers: [], jokerAt: 0, pos: null, viewing: null, toolAt: 0, left: false, diedAt: 0, workUntil: 0 });
  }

  // Computer players, so one person can try the game alone.
  addBot(p, now) {
    this.host(p);
    let n = 1;
    while ([...this.players.values()].some((q) => q.name === `Bot ${n}`)) n++;
    this.join(`Bot ${n}`, null, now).bot = true;
  }

  removeBots(p, now) {
    this.host(p);
    if (this.phase !== 'lobby') fail('err_started');
    for (const q of [...this.players.values()]) if (q.bot) this.leave(q.id, now);
  }

  leave(id, now) {
    const p = this.players.get(id);
    if (!p) return;
    // During a round the seat is kept, so the player can come back.
    if (this.phase !== 'lobby' && !p.bot) {
      Object.assign(p, { left: true, connected: false, seen: now, active: null, viewing: null, pos: null, token: crypto.randomBytes(16).toString('hex') });
      if (p.host) this.passHost();
      if (this.phase === 'meeting') {
        this.meeting.votes.delete(id);
        this.countIfComplete(now);
      }
      return this.checkWin();
    }
    this.players.delete(id);
    // Bots never stay behind on their own.
    if ([...this.players.values()].every((q) => q.bot)) { this.players.clear(); return this.reset(); }
    if (p.host) this.passHost();
    if (this.phase === 'meeting') {
      this.meeting.votes.delete(id);
      this.countIfComplete(now);
    }
    if (this.phase !== 'lobby') this.checkWin();
  }

  passHost() {
    const all = [...this.players.values()];
    for (const p of all) p.host = false;
    const next = all.find((p) => p.connected && !p.bot) ?? all.find((p) => !p.bot && !p.left);
    if (next) next.host = true;
  }

  host(p) { if (!p.host) fail('err_host'); }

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

  start(p, now) {
    this.host(p);
    if (this.phase !== 'lobby') fail('err_started');
    const stations = this.taskStations();
    if (!stations.length) fail('err_stations');
    if (!this.stations.some((s) => s.task === MEET)) fail('err_meet');
    const all = shuffle([...this.players.values()]);
    if (all.length < 3) fail('err_players');
    this.reset();
    // Saboteurs must start as the minority.
    const saboteurs = Math.min(this.settings.saboteurs, Math.floor((all.length - 1) / 2));
    all.forEach((q, i) => {
      this.clear(q);
      q.role = i < saboteurs ? 'mole' : 'crew';
      q.tasks = this.drawTasks(stations);
      q.readyAt = now + this.settings.cooldown * 1000;
      q.jokers = q.role === 'mole' ? [...JOKERS] : [];
      q.jokerAt = q.readyAt;
    });
    this.sabotageAt = now + this.settings.cooldown * 1000;
    this.phase = 'play';
  }

  taskStations() { return this.stations.filter((s) => s.task !== MEET && !TOOLS.includes(s.task)); }

  // Where a player says they are, in grid squares. Only the location map shows it.
  setPosition(p, pos) {
    if (![pos?.floor, pos?.x, pos?.y].every(Number.isFinite)) return;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    p.pos = { floor: clamp(Math.round(pos.floor), 0, GRID.floors - 1), x: clamp(pos.x, GRID.x0, GRID.x1), y: clamp(pos.y, GRID.y0, GRID.y1) };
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

  playing() { if (this.phase !== 'play') fail('err_now'); }

  // With notes: the player typed the code from the note at a station.
  enter(p, code, now) {
    this.playing();
    const station = this.stations.find((s) => s.code === String(code));
    if (!this.settings.notes || !station) fail('err_code');
    this.open(p, station, now);
  }

  // Without notes: the phone decides whether the player is close enough, and walls
  // may force them to open a station from further away.
  use(p, stationId, now) {
    this.playing();
    const station = this.stations.find((s) => s.id === stationId);
    if (!station || this.settings.notes) fail('err_now');
    this.open(p, station, now);
  }

  open(p, station, now) {
    if (station.task === MEET) fail('err_no_task');
    if (this.sabotage?.station === station.id && p.alive) {
      this.sabotage = null;
      this.sabotageAt = now + this.settings.cooldown * 2000;
      return;
    }
    if (now < (this.locks.get(station.id) ?? 0)) fail('err_locked');
    if (TOOLS.includes(station.task)) {
      if (!p.alive) fail('err_now');
      if (now < p.toolAt) fail('err_recharge');
      p.active = null;
      p.viewing = { station: station.id, kind: station.task, until: now + TOOL_MS };
      p.toolAt = now + TOOL_MS + TOOL_RECHARGE_MS;
      return;
    }
    const index = p.tasks.findIndex((t) => t.station === station.id && !t.done);
    if (index < 0) fail('err_no_task');
    p.viewing = null;
    p.active = { index, at: now };
  }

  done(p, now) {
    this.playing();
    if (!p.active || now - p.active.at < MIN_TASK_MS) fail('err_now');
    p.tasks[p.active.index].done = true;
    p.active = null;
    this.checkWin();
  }

  cancel(p) { p.active = p.viewing = null; }

  toolData(p, now) {
    if (!p.viewing || p.viewing.until <= now || this.phase !== 'play' || !p.alive) return null;
    const { station, kind } = p.viewing;
    const all = [...this.players.values()];
    const data = { station, kind, left: p.viewing.until - now };
    if (kind === 'vitals') data.people = all.map((q) => ({ id: q.id, name: q.name, alive: q.alive }));
    else {
      // Dots carry no names. Bodies that were not reported yet still show up.
      const present = all.filter((q) => q.known);
      data.dots = present.filter((q) => q.pos).map((q) => ({ ...q.pos, you: q === p }));
      data.unknown = present.filter((q) => !q.pos).length;
    }
    return data;
  }

  strike(p, targetId, now) {
    this.playing();
    const target = this.players.get(targetId);
    if (p.role !== 'mole' || !p.alive || !target?.alive || target.role === 'mole') fail('err_now');
    if (now < p.readyAt) fail('err_wait');
    target.alive = false;
    target.diedAt = now;
    target.active = target.viewing = null;
    p.readyAt = now + this.settings.cooldown * 1000;
    this.checkWin();
  }

  startSabotage(p, now) {
    this.playing();
    if (p.role !== 'mole') fail('err_now');
    if (this.sabotage || now < this.sabotageAt) fail('err_wait');
    const [station] = shuffle(this.taskStations());
    this.sabotage = { station: station.id, until: now + this.settings.sabotage * 1000 };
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
      for (const q of this.players.values()) {
        if (q.active && q.tasks[q.active.index].station === stationId) q.active = null;
        if (q.viewing?.station === stationId) q.viewing = null;
      }
    } else {
      const done = [...this.players.values()].filter((q) => q.role === 'crew').flatMap((q) => q.tasks).filter((t) => t.done);
      if (!done.length) fail('err_nothing');
      shuffle(done)[0].done = false;
    }
    p.jokers = p.jokers.filter((j) => j !== name);
    p.jokerAt = now + JOKER_GAP_MS;
  }

  report(p, targetId, now) {
    this.playing();
    const body = this.players.get(targetId);
    if (!p.alive) fail('err_now');
    if (now < this.silentUntil) fail('err_silent');
    if (!body || body.alive || !body.known) fail('err_not_body');
    this.openMeeting(p, body, now);
  }

  callMeeting(p, now) {
    this.playing();
    if (!p.alive || p.meetings < 1 || this.sabotage) fail('err_now');
    if (now < this.silentUntil) fail('err_silent');
    p.meetings--;
    this.openMeeting(p, null, now);
  }

  openMeeting(caller, body, now) {
    for (const q of this.players.values()) {
      q.active = q.viewing = null;
      if (!q.alive) q.known = false; // from now on everyone knows
    }
    // `known` true means "others still believe this player is alive".
    this.sabotage = this.effect = null;
    this.silentUntil = 0;
    this.locks.clear();
    this.phase = 'meeting';
    this.meeting = { caller: caller.name, body: body?.name ?? null, until: now + this.settings.talk * 1000, votes: new Map() };
  }

  vote(p, targetId, now) {
    if (this.phase !== 'meeting' || !p.alive) fail('err_now');
    if (targetId !== 0 && !this.players.get(targetId)?.alive) fail('err_now');
    this.meeting.votes.set(p.id, targetId);
    this.countIfComplete(now);
  }

  countIfComplete(now) {
    const voters = [...this.players.values()].filter((q) => q.alive && q.connected);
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

  checkWin() {
    if (this.phase === 'lobby' || this.phase === 'end') return;
    const all = [...this.players.values()];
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
    this.meeting = this.sabotage = null;
  }

  backToLobby(p) {
    this.host(p);
    this.reset();
    for (const q of [...this.players.values()]) if (q.left) this.players.delete(q.id);
    for (const q of this.players.values()) this.clear(q);
  }

  // A permanently running server must free itself from games everybody walked away from.
  cleanUp(now) {
    const all = [...this.players.values()].filter((p) => !p.bot);
    const gone = all.filter((p) => !p.connected && now - p.seen > IDLE_MS);
    if (all.length && gone.length === all.length) {
      this.players.clear();
      this.reset();
    } else if (this.phase === 'lobby') {
      for (const p of gone) this.leave(p.id, now);
    }
  }

  // Called once a second: bots walk, work, report and vote.
  runBots(now) {
    const all = [...this.players.values()];
    const bots = all.filter((p) => p.bot);
    if (!bots.length) return;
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
    const meet = this.stations.find((s) => s.task === MEET);
    const middle = (s) => ({ floor: s.floor, x: s.x + 0.5, y: s.y + 0.5 });
    const near = (a, b) => a && b && a.floor === b.floor && Math.hypot(a.x - b.x, a.y - b.y) <= 2;
    const fixer = bots.find((q) => q.alive && q.role === 'crew');
    for (const bot of bots) {
      if (this.phase !== 'play') return;
      bot.pos ??= middle(meet);
      // A body stays where it is until it has been found.
      if (!bot.alive && bot.known) continue;
      const body = all.find((q) => !q.alive && q.known && q.pos);
      if (bot.alive && bot.role === 'crew' && body && near(bot.pos, body.pos) && now >= this.silentUntil) {
        this.report(bot, body.id, now);
        return;
      }
      const alarm = this.sabotage && bot === fixer && this.sabotage.until - now < (this.settings.sabotage - 10) * 1000
        && this.stations.find((s) => s.id === this.sabotage.station);
      const hunting = bot.alive && bot.role === 'mole' && now >= bot.readyAt;
      const prey = hunting && all.find((q) => q.alive && q.role === 'crew' && q.pos);
      const task = bot.tasks.find((t) => !t.done);
      const station = task && this.stations.find((s) => s.id === task.station);
      let goal = station ? middle(station) : middle(meet);
      // Nobody came across the body for a while: go and look.
      if (bot === fixer && body && now - body.diedAt > 20_000) goal = body.pos;
      if (prey) goal = prey.pos;
      if (alarm) goal = middle(alarm);
      const dx = goal.x - bot.pos.x, dy = goal.y - bot.pos.y, far = Math.hypot(dx, dy);
      const step = Math.min(1, 1.5 / (far || 1));
      bot.pos = { floor: goal.floor, x: bot.pos.x + dx * step, y: bot.pos.y + dy * step };
      if (prey && near(bot.pos, prey.pos)) this.strike(bot, prey.id, now);
      else if (alarm && near(bot.pos, goal)) this.open(bot, alarm, now);
      else if (station && !alarm && !prey && near(bot.pos, middle(station))) {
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
    if (this.phase === 'play' || this.phase === 'meeting') this.runBots(now);
    const host = [...this.players.values()].find((p) => p.host);
    if (host && !host.connected && now - host.seen > HOST_TIMEOUT_MS &&
        [...this.players.values()].some((p) => p.connected)) this.passHost();
    if (this.phase === 'play' && this.sabotage && now >= this.sabotage.until) this.end('mole');
    else if (this.phase === 'meeting' && now >= this.meeting.until) this.count(now);
    else if (this.phase === 'result' && now >= this.resumeAt) {
      this.phase = 'play';
      for (const p of this.players.values()) p.readyAt = now + this.settings.cooldown * 1000;
      this.sabotageAt = now + this.settings.cooldown * 1000;
      this.checkWin();
    }
  }

  // What one player may see. Roles, deaths and note codes stay secret here.
  view(me, now) {
    const seesCodes = me.host && this.phase === 'lobby';
    const over = this.phase === 'end';
    const crewTasks = [...this.players.values()].filter((p) => p.role === 'crew' && !p.left).flatMap((p) => p.tasks);
    const playing = this.phase === 'play';
    return {
      phase: this.phase,
      settings: this.settings,
      rooms: this.rooms,
      stations: this.stations.map(({ code, ...s }) => (seesCodes ? { ...s, code } : s)),
      effect: playing && this.effect && this.effect.until > now ? { kind: this.effect.kind, left: this.effect.until - now } : null,
      silent: playing ? Math.max(0, this.silentUntil - now) : 0,
      locked: [...this.locks].filter(([, until]) => until > now).map(([id]) => id),
      you: {
        id: me.id, host: me.host, role: this.phase === 'lobby' ? null : me.role, alive: me.alive,
        tasks: me.tasks, active: me.active?.index ?? null, meetings: me.meetings,
        strikeIn: Math.max(0, me.readyAt - now),
        jokers: me.jokers,
        viewing: this.toolData(me, now),
        jokerIn: Math.max(0, me.jokerAt - now),
        sabotageIn: me.role === 'mole' ? Math.max(0, this.sabotageAt - now) : 0,
      },
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, host: p.host, connected: p.connected, bot: !!p.bot,
        // Others learn about a death only at the next meeting.
        // `out` is what everybody has been told; the mole also knows the rest.
        alive: over || p.id === me.id || me.role === 'mole' ? p.alive : p.known,
        out: !p.known,
        role: over || (me.role === 'mole' && p.role === 'mole' && this.phase !== 'lobby') ? p.role : null,
      })),
      progress: crewTasks.length ? crewTasks.filter((t) => t.done).length / crewTasks.length : 0,
      meeting: this.meeting && {
        caller: this.meeting.caller, body: this.meeting.body, left: Math.max(0, this.meeting.until - now),
        voted: [...this.meeting.votes.keys()], mine: this.meeting.votes.get(me.id) ?? null,
      },
      result: this.phase === 'result' ? this.result : null,
      sabotage: this.sabotage && { station: this.sabotage.station, left: Math.max(0, this.sabotage.until - now) },
      winner: this.winner,
    };
  }
}

module.exports = { Game, GameError, GRID, TASKS, GAMES, TOOLS, JOKERS };
