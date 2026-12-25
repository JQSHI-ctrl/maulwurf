'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { WebSocketServer } = require('ws');
const { Game, GameError } = require('./game');

const PORT = Number(process.env.PORT) || 3100;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  const file = path.join(PUBLIC, url === '/' ? 'index.html' : url);
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(404).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(data);
  });
});

const game = new Game();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
const send = (ws, msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); };

function broadcast() {
  const now = Date.now();
  for (const ws of wss.clients) {
    const me = game.players.get(ws.pid);
    if (!me) continue;
    // Photos are sent once per connection, not with every update.
    for (const p of game.players.values()) {
      if (p.photo && !ws.photos.has(p.id)) { ws.photos.add(p.id); send(ws, { type: 'photo', id: p.id, data: p.photo }); }
    }
    send(ws, { type: 'state', state: game.view(me, now) });
  }
}

function attach(ws, p) {
  for (const other of wss.clients) if (other !== ws && other.pid === p.id) other.pid = null;
  ws.pid = p.id;
  ws.photos = new Set();
  p.connected = true;
  send(ws, { type: 'joined', token: p.token });
}

function handle(ws, msg) {
  const now = Date.now();
  if (msg.type === 'join') {
    if (!game.players.has(ws.pid)) attach(ws, game.join(msg.name, msg.photo, now));
    return broadcast();
  }
  if (msg.type === 'rejoin') {
    const p = [...game.players.values()].find((q) => q.token === msg.token);
    if (!p) return send(ws, { type: 'gone' });
    attach(ws, p);
    return broadcast();
  }
  const me = game.players.get(ws.pid);
  if (!me) return;
  me.seen = now;
  let notice = null;
  switch (msg.type) {
    case 'plan': game.setPlan(me, msg.rooms, msg.stations); break;
    case 'joker': game.joker(me, msg.name, msg.station, now); break;
    case 'settings': game.setSettings(me, msg.settings); break;
    case 'addBot': game.addBot(me, now); break;
    case 'removeBots': game.removeBots(me, now); break;
    case 'start': game.start(me, now); break;
    case 'testStart': game.testStart(me, now); break;
    case 'test': game.testAction(me, msg.action, now); break;
    case 'checkin': game.checkin(me, msg.room, now); break;
    case 'enter': game.enter(me, msg.code, now); break;
    case 'use': game.use(me, msg.station, now); break;
    case 'cancel': game.cancel(me); break;
    case 'done': game.done(me, now); break;
    case 'arrive': game.arrive(me, now); break;
    case 'look': game.look(me, msg.room, now); break;
    case 'strike': notice = game.strikeCode(me, msg.code, now) ?? 'kill_ok'; break;
    case 'shield': game.medic(me, msg.code, now); notice = 'shield_set'; break;
    case 'report': game.reportCode(me, msg.code, now); break;
    case 'sabotage': game.startSabotage(me, now); break;
    case 'blackout': game.blackout(me, now); break;
    case 'meeting': game.callMeeting(me, now); break;
    case 'vote': game.vote(me, msg.id, now); break;
    case 'pause': game.pause(me, now); break;
    case 'resume': game.resume(me, now); break;
    case 'kick': game.kick(me, msg.id, now); break;
    case 'lobby': game.backToLobby(me); break;
    case 'leave': game.leave(me.id, now); ws.pid = null; send(ws, { type: 'gone' }); break;
    default: return;
  }
  if (notice) send(ws, { type: 'error', key: notice });
  // Whoever was taken out is told so.
  for (const other of wss.clients) {
    if (other.pid && !game.players.has(other.pid)) { other.pid = null; send(other, { type: 'gone' }); }
  }
  broadcast();
}

wss.on('connection', (ws) => {
  ws.photos = new Set();
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    try {
      handle(ws, msg);
    } catch (e) {
      if (e instanceof GameError) send(ws, { type: 'error', key: e.message });
      else console.error(e);
    }
  });
  ws.on('close', () => {
    const p = game.players.get(ws.pid);
    if (p) { p.connected = false; p.seen = Date.now(); }
  });
});

setInterval(() => { game.tick(Date.now()); broadcast(); }, 1000);
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 15_000);

// Free Cloudflare quick tunnel: no account, new address on every start.
function tunnel() {
  const local = path.join(__dirname, 'cloudflared');
  const child = spawn(fs.existsSync(local) ? local : 'cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`]);
  let shown = false;
  child.stderr.on('data', (d) => {
    const url = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    if (url && !shown) { shown = true; console.log(`\nInternet (alle Netze): ${url}`); }
  });
  child.on('error', () => console.log('\ncloudflared nicht gefunden, siehe README.md. WLAN funktioniert trotzdem.'));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { child.kill(); process.exit(0); });
}

server.listen(PORT, () => {
  console.log('Maulwurf läuft. Im selben WLAN öffnen:');
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list) if (a.family === 'IPv4' && !a.internal) console.log(`  http://${a.address}:${PORT}`);
  }
  console.log(`Auf diesem PC: http://localhost:${PORT}`);
  if (process.argv.includes('--tunnel')) tunnel();
});
