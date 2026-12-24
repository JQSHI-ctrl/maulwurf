'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game } = require('../game');

const plan = [
  { id: 1, x: 0, y: 0, w: 5, h: 5, name: 'Küche', task: 'numbers' },
  { id: 2, x: 5, y: 0, w: 5, h: 5, name: 'Bad', task: 'wires' },
];
function setup(n = 4) {
  const g = new Game();
  const all = Array.from({ length: n }, (_, i) => g.join(`p${i}`, null, 0));
  g.setPlan(all[0], plan);
  g.start(all[0], 0);
  return { g, all, mole: all.find((p) => p.role === 'mole'), crew: all.filter((p) => p.role === 'crew') };
}

test('start needs stations and three players', () => {
  const g = new Game();
  const a = g.join('a', null, 0);
  assert.throws(() => g.start(a, 0), /err_stations/);
  g.setPlan(a, plan);
  assert.throws(() => g.start(a, 0), /err_players/);
});

test('secrets: no codes, roles or unreported deaths for residents', () => {
  const { g, mole, crew } = setup();
  g.strike(mole, crew[0].id, 30_000);
  const v = g.view(crew[1], 30_000);
  assert.ok(v.rooms.every((r) => !('code' in r)));
  assert.ok(v.players.every((p) => p.role === null && p.alive));
});

test('tasks need the room code; all done means residents win', () => {
  const { g, crew } = setup();
  assert.throws(() => g.enter(crew[0], '000', 0), /err_code/);
  for (const p of crew) {
    for (const task of p.tasks) {
      g.enter(p, g.rooms.find((r) => r.id === task.room).code, 0);
      assert.throws(() => g.done(p, 100), /err_now/);
      g.done(p, 5000);
    }
  }
  assert.strictEqual(g.winner, 'crew');
});

test('report, vote and eject the mole', () => {
  const { g, mole, crew } = setup();
  assert.throws(() => g.strike(mole, crew[0].id, 0), /err_wait/);
  g.strike(mole, crew[0].id, 30_000);
  assert.throws(() => g.report(crew[1], crew[2].id, 31_000), /err_not_body/);
  g.report(crew[1], crew[0].id, 31_000);
  assert.strictEqual(g.view(crew[2], 31_000).players.find((p) => p.id === crew[0].id).alive, false);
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

test('the mole wins once residents are no longer in the majority', () => {
  const { g, mole, crew } = setup(3);
  g.strike(mole, crew[0].id, 30_000);
  assert.strictEqual(g.winner, 'mole');
});

test('codes stay the same when the plan is edited', () => {
  const g = new Game();
  const a = g.join('a', null, 0);
  g.setPlan(a, plan);
  const codes = g.rooms.map((r) => r.code);
  g.setPlan(a, g.rooms.map((r) => ({ ...r, name: 'neu', code: undefined })));
  assert.deepStrictEqual(g.rooms.map((r) => r.code), codes);
});

test('an abandoned game is cleared, the house stays', () => {
  const { g, all } = setup();
  for (const p of all) Object.assign(p, { connected: false, seen: 0 });
  g.tick(299_000);
  assert.strictEqual(g.players.size, 4);
  g.tick(301_000);
  assert.strictEqual(g.players.size, 0);
  assert.strictEqual(g.phase, 'lobby');
  assert.strictEqual(g.rooms.length, 2);
});
