'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game, GAMES, JOKERS } = require('../game');

const rooms = [{ id: 1, x: 0, y: 0, w: 10, h: 5, name: 'Küche' }];
const stations = [{ id: 1, x: 1, y: 1, task: 'numbers' }, { id: 2, x: 6, y: 1, task: 'wires' }, { id: 7, x: 4, y: 4, task: 'meet' }];
function setup(n = 4) {
  const g = new Game();
  const all = Array.from({ length: n }, (_, i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], rooms, stations);
  g.start(all[0], 0);
  return { g, all, mole: all.find((p) => p.role === 'mole'), crew: all.filter((p) => p.role === 'crew') };
}
function solveAll(g, p) {
  for (const task of p.tasks) { g.use(p, task.station, 0); g.done(p, 5000); }
}

test('start needs placed tasks and three players', () => {
  const g = new Game();
  const a = g.join('a', null, 0);
  assert.throws(() => g.start(a, 0), /err_stations/);
  g.setPlan(a, rooms, stations);
  assert.throws(() => g.start(a, 0), /err_players/);
});

test('secrets: no roles or unreported deaths for residents', () => {
  const { g, mole, crew } = setup();
  g.strike(mole, crew[0].id, 30_000);
  const v = g.view(crew[1], 30_000);
  assert.ok(v.players.every((p) => p.role === null && p.alive));
  assert.deepStrictEqual(v.you.jokers, []);
});

test('unknown stations are refused; all done means residents win', () => {
  const { g, crew } = setup();
  assert.throws(() => g.use(crew[0], 99, 0), /err_now/);
  g.use(crew[0], 1, 0);
  assert.throws(() => g.done(crew[0], 100), /err_now/);
  for (const p of crew) solveAll(g, p);
  assert.strictEqual(g.winner, 'crew');
});

test('report, vote and eject the mole', () => {
  const { g, mole, crew } = setup();
  assert.throws(() => g.strike(mole, crew[0].id, 0), /err_wait/);
  g.strike(mole, crew[0].id, 30_000);
  assert.throws(() => g.report(crew[1], crew[2].id, 31_000), /err_not_body/);
  g.report(crew[1], crew[0].id, 31_000);
  for (const p of [mole, crew[1], crew[2]]) g.vote(p, mole.id, 32_000);
  assert.strictEqual(g.result.mole, true);
  g.tick(41_000);
  assert.strictEqual(g.winner, 'crew');
});

test('a tie ejects nobody; an ignored blackout lets the mole win', () => {
  const { g, mole, crew } = setup();
  g.callMeeting(crew[0], 0);
  g.vote(crew[0], mole.id, 0);
  g.vote(mole, crew[0].id, 0);
  g.tick(121_000);
  assert.strictEqual(g.result.id, 0);
  g.tick(130_000);
  g.startSabotage(mole, 160_000);
  g.tick(251_000);
  assert.strictEqual(g.winner, 'mole');
});

test('jokers: each once, with a pause, only for the mole', () => {
  const { g, mole, crew } = setup();
  assert.strictEqual(mole.jokers.length, JOKERS.length);
  assert.throws(() => g.joker(crew[0], 'eyes', 0, 30_000), /err_now/);
  g.joker(mole, 'eyes', 0, 30_000);
  assert.strictEqual(g.view(crew[0], 31_000).effect.kind, 'eyes');
  assert.throws(() => g.joker(mole, 'freeze', 0, 31_000), /err_wait/);
  assert.throws(() => g.joker(mole, 'eyes', 0, 60_000), /err_now/);
  assert.throws(() => g.joker(mole, 'undo', 0, 60_000), /err_nothing/);
  g.use(crew[0], 1, 60_000);
  g.done(crew[0], 63_000);
  g.joker(mole, 'undo', 0, 64_000);
  assert.ok(crew[0].tasks.every((t) => !t.done));
  g.joker(mole, 'lock', 1, 90_000);
  assert.throws(() => g.use(crew[1], 1, 91_000), /err_locked/);
  g.use(crew[1], 1, 136_000);
  g.joker(mole, 'silence', 0, 140_000);
  assert.throws(() => g.callMeeting(crew[0], 141_000), /err_silent/);
  g.callMeeting(crew[0], 166_000);
});

test('surprise tasks change and repeat to fill the list', () => {
  const g = new Game();
  const all = [0, 1, 2].map((i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], [], [{ id: 1, x: 1, y: 1, task: 'mix' }, { id: 7, x: 4, y: 4, task: 'meet' }]);
  g.settings.tasks = 3;
  g.start(all[0], 0);
  const p = all.find((q) => q.role === 'crew');
  assert.strictEqual(new Set(p.tasks.map((t) => t.kind)).size, 3);
  assert.ok(p.tasks.every((t) => GAMES.includes(t.kind)));
});

test('the mole wins once residents are no longer in the majority', () => {
  const { g, mole, crew } = setup(3);
  g.strike(mole, crew[0].id, 30_000);
  assert.strictEqual(g.winner, 'mole');
});

test('devices: heart monitor shows deaths, location map shows nameless dots', () => {
  const g = new Game();
  const all = [0, 1, 2, 3].map((i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], rooms, [...stations, { id: 8, x: 2, y: 2, task: 'vitals' }, { id: 9, x: 3, y: 3, task: 'radar' }]);
  g.start(all[0], 0);
  const mole = all.find((p) => p.role === 'mole');
  const [a, b, c] = all.filter((p) => p.role === 'crew');
  assert.ok(all.every((p) => p.tasks.every((t) => t.station < 7)));
  g.setPosition(b, { floor: 0, x: 4.5, y: 99 });
  g.strike(mole, c.id, 30_000);
  g.use(a, 8, 30_000);
  assert.strictEqual(g.view(a, 31_000).you.viewing.people.find((p) => p.id === c.id).alive, false);
  assert.strictEqual(g.view(b, 31_000).you.viewing, null);
  assert.strictEqual(g.view(a, 46_000).you.viewing, null);
  assert.throws(() => g.use(a, 9, 46_000), /err_recharge/);
  g.use(a, 9, 76_000);
  const map = g.view(a, 77_000).you.viewing;
  assert.deepStrictEqual(map.dots, [{ floor: 0, x: 4.5, y: 88, you: false }]);
  assert.strictEqual(map.unknown, 3);
});

test('one meeting point is required and only the newest one counts', () => {
  const g = new Game();
  const all = [0, 1, 2].map((i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], rooms, [stations[0]]);
  assert.throws(() => g.start(all[0], 0), /err_meet/);
  g.setPlan(all[0], rooms, [...stations, { id: 9, x: 8, y: 8, task: 'meet' }]);
  assert.deepStrictEqual(g.stations.filter((s) => s.task === 'meet').map((s) => s.id), [9]);
  g.start(all[0], 0);
  assert.throws(() => g.use(all[0], 9, 0), /err_no_task/);
});

test('opening a station: task, meeting point and blackout', () => {
  const { g, mole, crew } = setup();
  g.use(crew[0], 1, 0);
  g.done(crew[0], 3000);
  assert.ok(crew[0].tasks.find((t) => t.station === 1).done);
  assert.throws(() => g.use(crew[0], 7, 0), /err_no_task/);
  g.startSabotage(mole, 30_000);
  g.use(crew[1], g.sabotage.station, 31_000);
  assert.strictEqual(g.sabotage, null);
});

test('with notes a station opens only with its code', () => {
  const g = new Game();
  const all = [0, 1, 2].map((i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], rooms, stations);
  g.setSettings(all[0], { notes: 1 });
  const note = g.view(all[0], 0).stations.find((s) => s.id === 1).code;
  assert.ok(g.view(all[1], 0).stations.every((s) => !('code' in s)));
  g.start(all[0], 0);
  assert.throws(() => g.use(all[1], 1, 0), /err_now/);
  g.enter(all[1], note, 0);
  assert.ok(all[1].active);
});

test('the mole gets tasks that look real and never count', () => {
  const { g, mole, crew } = setup();
  assert.strictEqual(mole.tasks.length, crew[0].tasks.length);
  solveAll(g, mole);
  assert.ok(mole.tasks.every((t) => t.done));
  assert.strictEqual(g.view(crew[0], 9000).progress, 0);
  assert.strictEqual(g.phase, 'play');
});

test('the map can grow beyond its basic size', () => {
  const g = new Game();
  const a = g.join('a', null, 0);
  g.setPlan(a, [{ id: 1, floor: 0, x: -10, y: 30, w: 8, h: 6, name: 'Garten' }], []);
  assert.strictEqual(g.rooms[0].x, -10);
  assert.strictEqual(g.rooms[0].y, 30);
  g.setPosition(a, { floor: 0, x: 45.5, y: -12 });
  assert.deepStrictEqual(a.pos, { floor: 0, x: 45.5, y: -12 });
});

test('bots let one person play a whole game', () => {
  const g = new Game();
  const me = g.join('me', null, 0);
  g.setPlan(me, rooms, stations);
  g.addBot(me, 0);
  g.addBot(me, 0);
  g.addBot(me, 0);
  g.setSettings(me, { cooldown: 10 });
  g.start(me, 0);
  let now = 0;
  while (g.phase !== 'end' && now < 900_000) {
    now += 1000;
    me.seen = now;
    g.tick(now);
    if (g.phase === 'meeting' && me.alive && !g.meeting.votes.has(me.id)) g.vote(me, 0, now);
  }
  assert.strictEqual(g.phase, 'end');
});

test('bots never host and leave with the last person', () => {
  const g = new Game();
  const me = g.join('me', null, 0);
  g.addBot(me, 0);
  g.leave(me.id, 0);
  assert.strictEqual(g.players.size, 0);
});

test('leaving a running round keeps the seat; dead players come back as ghosts', () => {
  const { g, crew } = setup();
  const [a, b] = crew;
  const token = a.token;
  a.alive = false;
  g.leave(a.id, 0);
  assert.ok(g.players.has(a.id));
  assert.throws(() => g.join('nobody', null, 0), /err_started/);
  const back = g.join(a.name.toUpperCase(), null, 0);
  assert.strictEqual(back, a);
  assert.strictEqual(back.alive, false);
  assert.notStrictEqual(back.token, token);
  assert.throws(() => g.join(b.name, null, 0), /err_started/); // still connected
  g.leave(b.id, 0);
  assert.strictEqual(g.join(b.name, null, 0).alive, true);
});

test('an abandoned game is cleared, the house stays', () => {
  const { g, all } = setup();
  for (const p of all) Object.assign(p, { connected: false, seen: 0 });
  g.tick(301_000);
  assert.strictEqual(g.players.size, 0);
  assert.strictEqual(g.stations.length, 3);
});
