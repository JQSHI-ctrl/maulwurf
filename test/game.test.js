'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game, GAMES, JOKERS } = require('../game');

const rooms = [{ id: 1, x: 0, y: 0, w: 10, h: 5, name: 'Küche' }];
const stations = [{ id: 1, x: 1, y: 1, task: 'numbers' }, { id: 2, x: 6, y: 1, task: 'wires' }];
function setup(n = 4) {
  const g = new Game();
  const all = Array.from({ length: n }, (_, i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], rooms, stations);
  g.start(all[0], 0);
  return { g, all, mole: all.find((p) => p.role === 'mole'), crew: all.filter((p) => p.role === 'crew') };
}
const code = (g, id) => g.stations.find((s) => s.id === id).code;
function solveAll(g, p) {
  for (const task of p.tasks) { g.enter(p, code(g, task.station), 0); g.done(p, 5000); }
}

test('start needs placed tasks and three players', () => {
  const g = new Game();
  const a = g.join('a', null, 0);
  assert.throws(() => g.start(a, 0), /err_stations/);
  g.setPlan(a, rooms, stations);
  assert.throws(() => g.start(a, 0), /err_players/);
});

test('secrets: no codes, roles or unreported deaths for residents', () => {
  const { g, mole, crew } = setup();
  g.strike(mole, crew[0].id, 30_000);
  const v = g.view(crew[1], 30_000);
  assert.ok(v.stations.every((s) => !('code' in s)));
  assert.ok(v.players.every((p) => p.role === null && p.alive));
  assert.deepStrictEqual(v.you.jokers, []);
});

test('tasks need the station code; all done means residents win', () => {
  const { g, crew } = setup();
  assert.throws(() => g.enter(crew[0], '000', 0), /err_code/);
  g.enter(crew[0], code(g, 1), 0);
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
  g.enter(crew[0], code(g, 1), 60_000);
  g.done(crew[0], 63_000);
  g.joker(mole, 'undo', 0, 64_000);
  assert.ok(crew[0].tasks.every((t) => !t.done));
  g.joker(mole, 'lock', 1, 90_000);
  assert.throws(() => g.enter(crew[1], code(g, 1), 91_000), /err_locked/);
  g.enter(crew[1], code(g, 1), 136_000);
  g.joker(mole, 'silence', 0, 140_000);
  assert.throws(() => g.callMeeting(crew[0], 141_000), /err_silent/);
  g.callMeeting(crew[0], 166_000);
});

test('surprise tasks change and repeat to fill the list', () => {
  const g = new Game();
  const all = [0, 1, 2].map((i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], [], [{ id: 1, x: 1, y: 1, task: 'mix' }]);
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

test('codes stay the same when the plan is edited', () => {
  const g = new Game();
  const a = g.join('a', null, 0);
  g.setPlan(a, rooms, stations);
  const codes = g.stations.map((s) => s.code);
  g.setPlan(a, rooms, g.stations.map((s) => ({ ...s, x: 3, code: undefined })));
  assert.deepStrictEqual(g.stations.map((s) => s.code), codes);
});

test('an abandoned game is cleared, the house stays', () => {
  const { g, all } = setup();
  for (const p of all) Object.assign(p, { connected: false, seen: 0 });
  g.tick(301_000);
  assert.strictEqual(g.players.size, 0);
  assert.strictEqual(g.stations.length, 2);
});
