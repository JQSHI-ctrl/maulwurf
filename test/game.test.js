'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Game, WAY } = require('../game.js');

const ROOMS = [
  { id: 1, floor: 0, x: 0, y: 0, w: 6, h: 6, name: 'Küche' },
  { id: 2, floor: 0, x: 6, y: 0, w: 6, h: 6, name: 'Bad' },
  { id: 3, floor: 0, x: 0, y: 6, w: 6, h: 4, name: 'küche' }, // same name: same zone
];
const STATIONS = [
  { id: 1, floor: 0, x: 1, y: 1, task: 'numbers' },
  { id: 2, floor: 0, x: 1, y: 7, task: 'wires' },
  { id: 3, floor: 0, x: 7, y: 1, task: 'sprint' },
  { id: 4, floor: 0, x: 8, y: 1, task: 'cams' },
];
const S = 1000;

function setup(n = 4, settings = {}) {
  const g = new Game();
  const ps = Array.from({ length: n }, (_, i) => g.join(`P${i}`, null, 0));
  g.setPlan(ps[0], ROOMS, STATIONS);
  g.setSettings(ps[0], { cooldown: 10, ...settings });
  g.start(ps[0], 0);
  const mole = ps.find((p) => p.role === 'mole');
  const crew = ps.filter((p) => p.role === 'crew');
  return { g, ps, mole, crew, host: ps[0] };
}
const special = (crew, name) => {
  for (const p of crew) if (p.special === name) p.special = null;
  crew[0].special = name;
  return crew[0];
};
const err = (fn, key) => assert.throws(fn, (e) => e.message === key);

test('start: unique two-digit codes, three different specials, mole has own fake tasks', () => {
  const { g, ps, mole, crew } = setup(5);
  assert.equal(new Set(ps.map((p) => p.code)).size, 5);
  for (const p of ps) assert.match(p.code, /^[1-9]\d$/);
  assert.deepEqual(crew.map((p) => p.special).filter(Boolean).sort(), ['bait', 'detective', 'medic']);
  assert.equal(mole.special, null);
  assert.ok(mole.tasks.length);
  for (const t of mole.tasks) t.done = true;
  assert.equal(g.view(crew[0], S).progress, 0);
});

test('rooms with the same name are one zone', () => {
  const { g, crew } = setup();
  assert.deepEqual(g.zones().map((z) => z.name), ['Küche', 'Bad']);
  g.checkin(crew[0], 'küche', S);
  crew[0].tasks = [{ station: 1, kind: 'numbers', done: false }, { station: 2, kind: 'wires', done: false }];
  g.use(crew[0], 1, S);
  g.done(crew[0], 4 * S);
  g.use(crew[0], 2, 5 * S);
  assert.equal(crew[0].active.index, 1);
});

test('tasks only in the checked-in room, leaving it closes them', () => {
  const { g, crew } = setup();
  const p = crew[0];
  p.tasks = [{ station: 1, kind: 'numbers', done: false }];
  err(() => g.use(p, 1, S), 'err_room');
  g.checkin(p, 'bad', S);
  err(() => g.use(p, 1, S), 'err_room');
  g.checkin(p, 'küche', S);
  g.use(p, 1, S);
  g.checkin(p, WAY, 2 * S);
  assert.equal(p.active, null);
  assert.equal(p.lastRoom, 'küche');
  err(() => g.done(p, 9 * S), 'err_now');
});

test('a player only gets their own tasks and no foreign secrets', () => {
  const { g, mole, crew } = setup(5);
  crew[0].tasks = [{ station: 1, kind: 'numbers', done: false }];
  const v = g.view(crew[0], S);
  assert.deepEqual(v.stations.map((s) => s.id).sort(), [1, 4]);
  const json = JSON.stringify(v);
  for (const p of [mole, ...crew.slice(1)]) assert.ok(!json.includes(`"code":"${p.code}"`));
  assert.ok(v.players.every((p) => p.role === null && !('code' in p) && !('special' in p)));
  assert.equal(v.you.lockable.length, 0);
  assert.equal(v.test, null);
});

test('timed run: finish in the other room in time, otherwise start again', () => {
  const { g, crew } = setup(4, { sprint: 20 });
  const p = crew[0];
  p.tasks = [{ station: 3, kind: 'sprint', done: false }];
  g.checkin(p, 'bad', S);
  g.use(p, 3, S);
  assert.equal(p.timer.dest, 'küche');
  err(() => g.arrive(p, 2 * S), 'err_room');
  g.checkin(p, 'küche', 3 * S);
  err(() => g.arrive(p, 30 * S), 'err_late');
  g.checkin(p, 'bad', 31 * S);
  g.use(p, 3, 31 * S);
  g.checkin(p, 'küche', 32 * S);
  g.arrive(p, 33 * S);
  assert.ok(p.tasks[0].done);
});

test('kill by code: cooldown, three second lock, body until reported, then ghost', () => {
  const { g, mole, crew } = setup(5);
  const [a, b] = crew;
  for (const p of crew) p.special = null;
  err(() => g.strikeCode(mole, a.code, S), 'err_wait');
  err(() => g.strikeCode(mole, mole.code, 11 * S), 'err_wrong_code');
  err(() => g.strikeCode(mole, a.code, 12 * S), 'err_code_wait');
  assert.equal(g.strikeCode(mole, a.code, 15 * S), null);
  assert.equal(g.view(a, 15 * S).you.corpse, true);
  assert.equal(g.view(b, 15 * S).players.find((p) => p.id === a.id).alive, true);
  err(() => g.checkin(a, 'bad', 16 * S), 'err_corpse');
  g.reportCode(b, a.code, 17 * S);
  assert.equal(g.phase, 'meeting');
  assert.deepEqual(g.view(b, 17 * S).meeting.dead, [{ id: a.id, name: a.name }]);
  for (const p of g.all().filter((q) => q.alive)) g.vote(p, 0, 18 * S);
  g.tick(30 * S);
  assert.equal(g.phase, 'play');
  assert.equal(g.view(a, 30 * S).you.corpse, false);
  g.checkin(a, 'bad', 31 * S); // ghosts carry on with their tasks
  err(() => g.vote(a, 0, 31 * S), 'err_now');
});

test('meeting shows each player their own last status', () => {
  const { g, crew } = setup();
  g.checkin(crew[0], 'bad', S);
  g.checkin(crew[0], WAY, 2 * S);
  g.callMeeting(crew[1], 3 * S);
  assert.deepEqual(g.view(crew[0], 3 * S).meeting.status, { room: WAY, last: 'bad' });
});

test('cameras: who is there, watched warning, live view of a kill', () => {
  const { g, mole, crew } = setup(5);
  const [guard, victim] = crew;
  for (const p of crew) p.special = null;
  g.checkin(guard, 'bad', S);
  g.checkin(victim, 'küche', S);
  g.checkin(mole, 'küche', S);
  g.use(guard, 4, S);
  g.look(guard, 'küche', S);
  assert.deepEqual(g.view(guard, S).you.cam.people.map((p) => p.id).sort(), [victim.id, mole.id].sort());
  assert.equal(g.view(victim, S).you.watched, true);
  assert.equal(g.view(guard, S).you.watched, false);
  g.strikeCode(mole, victim.code, 11 * S);
  assert.deepEqual([g.view(guard, 11 * S).you.witness.killer, g.view(guard, 11 * S).you.witness.victim], [mole.name, victim.name]);
  assert.equal(g.view(mole, 11 * S).you.witness, null);
  g.cancel(guard);
  assert.equal(g.view(mole, 11 * S).you.watched, false);
});

test('blackout: 15 seconds without room info for the crew', () => {
  const { g, mole, crew } = setup();
  err(() => g.blackout(crew[0], 11 * S), 'err_now');
  g.blackout(mole, 11 * S);
  assert.equal(g.view(crew[0], 12 * S).you.dark, 14 * S);
  assert.equal(g.view(mole, 12 * S).you.dark, 0);
  err(() => g.checkin(crew[0], 'bad', 12 * S), 'err_dark');
  err(() => g.callMeeting(crew[0], 12 * S), 'err_dark');
  g.checkin(crew[0], 'bad', 27 * S);
});

test('one code input: role decides, plain crew only reports', () => {
  const { g, mole, crew } = setup(5);
  for (const p of crew) p.special = null;
  const [a, b, medic] = crew;
  medic.special = 'medic';
  err(() => g.useCode(a, b.code, S), 'err_wrong_code');
  assert.equal(g.useCode(medic, a.code, 2 * S), 'code_ok');
  assert.equal(g.useCode(mole, a.code, 11 * S), 'err_blocked');
  assert.equal(g.useCode(mole, b.code, 22 * S), 'code_ok');
  assert.ok(!b.alive);
  assert.equal(g.useCode(a, b.code, 23 * S), null);
  assert.equal(g.phase, 'meeting');
});

test('medic: one shield, a blocked kill restarts the cooldown', () => {
  const { g, mole, crew } = setup(5);
  const medic = special(crew, 'medic');
  const [, a, b] = crew;
  a.special = b.special = null;
  g.medic(medic, a.code, S);
  err(() => g.medic(medic, b.code, 2 * S), 'err_now');
  assert.equal(g.strikeCode(mole, a.code, 11 * S), 'err_blocked');
  assert.ok(a.alive);
  err(() => g.strikeCode(mole, a.code, 12 * S), 'err_wait');
  assert.ok(!('shield' in g.view(a, 12 * S).you));
});

test('detective: only they get the clues', () => {
  const { g, mole, crew } = setup(5);
  const detective = special(crew, 'detective');
  const [, victim, other] = crew;
  victim.special = other.special = null;
  g.checkin(victim, 'bad', S);
  g.checkin(mole, 'bad', S);
  g.startSabotage(mole, 11 * S);
  g.strikeCode(mole, victim.code, 12 * S);
  g.report(detective, victim.id, 62 * S);
  assert.deepEqual(g.view(detective, 62 * S).you.clue, { victim: victim.name, from: 40, to: 60, room: 'Bad', sabotage: true });
  assert.equal(g.view(other, 62 * S).you.clue, null);
});

test('bait: alarm for everyone ten seconds after the kill, with the room', () => {
  const { g, mole, crew } = setup(5);
  const bait = special(crew, 'bait');
  g.checkin(bait, 'bad', S);
  g.strikeCode(mole, bait.code, 11 * S);
  g.tick(20 * S);
  assert.equal(g.phase, 'play');
  g.tick(21 * S);
  assert.equal(g.phase, 'meeting');
  assert.equal(g.meeting.bait, 'Bad');
});

test('pause freezes every clock; resume takes ten seconds', () => {
  const { g, host, mole, crew } = setup(4, { cooldown: 30 });
  err(() => g.pause(crew.find((p) => p !== host), S), 'err_host');
  g.checkin(crew[0], 'bad', S);
  crew[0].tasks = [{ station: 3, kind: 'sprint', done: false }];
  g.use(crew[0], 3, S);
  g.pause(host, 5 * S);
  err(() => g.checkin(crew[0], 'küche', 6 * S), 'err_paused');
  assert.equal(g.view(mole, 100 * S).you.strikeIn, 25 * S);
  g.tick(100 * S);
  g.resume(host, 100 * S);
  assert.equal(g.view(mole, 104 * S).paused.left, 6 * S);
  g.tick(109 * S);
  assert.ok(g.paused);
  g.tick(110 * S);
  assert.equal(g.paused, null);
  assert.equal(g.view(mole, 110 * S).you.strikeIn, 25 * S);
  assert.equal(g.view(crew[0], 110 * S).you.timer.left, 16 * S);
});

test('host tools: remove a player and end the round', () => {
  const { g, host } = setup(5);
  const other = g.all().find((p) => p !== host && p.role === 'crew');
  g.kick(host, other.id, S);
  assert.ok(!g.players.has(other.id));
  g.backToLobby(host);
  assert.equal(g.phase, 'lobby');
});

test('reload keeps the seat: same name comes back with role and room', () => {
  const { g, crew } = setup();
  const p = crew[0];
  g.checkin(p, 'bad', S);
  p.connected = false;
  const back = g.join(p.name, null, 2 * S);
  assert.equal(back, p);
  assert.equal(back.room, 'bad');
});

test('sabotage is repaired from its room; votes and wins still work', () => {
  const { g, mole, crew } = setup();
  g.startSabotage(mole, 11 * S);
  const s = g.stations.find((x) => x.id === g.sabotage.station);
  g.checkin(crew[0], g.zoneOf(s), 12 * S);
  g.use(crew[0], s.id, 12 * S);
  assert.equal(g.sabotage, null);
  g.callMeeting(crew[0], 13 * S);
  for (const p of g.all()) g.vote(p, mole.id, 14 * S);
  g.tick(30 * S);
  assert.equal(g.winner, 'crew');
});

test('notes mode: the code checks in and opens', () => {
  const { g, crew } = setup(4, { notes: 1 });
  crew[0].tasks = [{ station: 1, kind: 'numbers', done: false }];
  g.enter(crew[0], g.stations[0].code, S);
  assert.equal(crew[0].room, 'küche');
  assert.ok(crew[0].active);
});

test('test mode: alone, every task but the surprise, house comes back', () => {
  const g = new Game();
  const me = g.join('Admin', null, 0);
  g.setPlan(me, ROOMS, STATIONS);
  g.testStart(me, 0);
  assert.equal(g.phase, 'play');
  const kinds = me.tasks.map((t) => t.kind);
  assert.ok(kinds.includes('sprint') && kinds.includes('custom') && !kinds.includes('mix'));
  assert.equal(kinds.length, 34);
  for (const s of g.stations) assert.notEqual(g.zoneOf(s), '~out');
  assert.equal(g.view(me, S).test.length, 3);
  for (const a of ['role:mole', 'role:medic', 'body', 'blackout', 'die', 'revive', 'watch', 'meeting', 'sabotage']) g.testAction(me, a, 5 * S);
  g.tick(500 * S);
  assert.notEqual(g.phase, 'end');
  g.backToLobby(me);
  assert.deepEqual(g.rooms.map((r) => r.name), ['Küche', 'Bad', 'küche']);
  assert.equal(g.players.size, 1);
  const two = g.join('B', null, 0);
  err(() => g.testStart(me, 0), 'err_test_alone');
  err(() => g.testStart(two, 0), 'err_host');
});

test('bots play a whole round by themselves', () => {
  const g = new Game();
  const host = g.join('Host', null, 0);
  g.setPlan(host, ROOMS, STATIONS);
  g.setSettings(host, { cooldown: 10, talk: 30, tasks: 2 });
  for (let i = 0; i < 4; i++) g.addBot(host, 0);
  g.start(host, 0);
  for (let now = 0; g.phase !== 'end' && now < 3_600_000; now += S) g.tick(now);
  assert.equal(g.phase, 'end');
});

test('abandoned games are cleared', () => {
  const { g, ps } = setup();
  for (const p of ps) p.connected = false;
  g.tick(6 * 60 * S);
  assert.equal(g.players.size, 0);
});
