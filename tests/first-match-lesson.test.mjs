import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const between = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));

// First match on a device: one new thing at a time. Every match after that is unchanged.
function harness({ seen = null, shown = false, HOST = false, mode = 'solo' } = {}) {
  const ctx = vm.createContext({
    HOST, coach: { shown }, COACH_KEY: 'k', storage: { get: () => seen }, view: { L: 1.42 },
    PUPS: ['BIG', 'MULTI', 'WALL'], rand: (a, b) => (a + b) / 2, Math, game: { mode, pups: [], lesson: -1 },
  });
  vm.runInContext(between('const firstMatch =', '\nfunction newMatch') + '\n' + between('function spawnPup()', '\n// every goal on the scoreboard')
    + '\nthis.firstMatch = firstMatch; this.spawnPup = spawnPup;', ctx);
  return ctx;
}

test('only a real first match counts: not the demo, not VR, not a returning player', () => {
  assert.equal(harness().firstMatch('solo'), true);
  assert.equal(harness().firstMatch('duo'), true);
  assert.equal(harness().firstMatch('demo'), false);
  assert.equal(harness({ HOST: true }).firstMatch('solo'), false);
  assert.equal(harness({ seen: '1' }).firstMatch('solo'), false);
  assert.equal(harness({ shown: true }).firstMatch('solo'), false, 'second match in one visit, storage blocked');
});

test('first match: BIG, MULTI, WALL in that order, one at a time, dead centre', () => {
  const c = harness(); c.game.lesson = 0;
  const got = [];
  for (let i = 0; i < 3; i++) {
    c.spawnPup(); c.spawnPup();                      // a second call while one is out adds nothing
    assert.equal(c.game.pups.length, 1);
    const p = c.game.pups.pop(); got.push(p.type);
    assert.equal(p.u, 0.5); assert.equal(p.life, 14);
  }
  assert.deepEqual(got, ['BIG', 'MULTI', 'WALL']);
  c.spawnPup(); assert.equal(c.game.pups[0].life, 9, 'then the normal rules');
});

test('newMatch sets the lesson before the coach marks the device as seen', () => {
  assert.match(html, /game\.lesson = firstMatch\(mode\) \? 0 : -1; if \(game\.lesson === 0\) \{ game\.pupT = 3; game\.envT = 36; \}/);
  const start = between('function start(mode', '\nfunction toMenu');
  assert.ok(start.indexOf('newMatch(mode)') >= 0 && start.indexOf('newMatch(mode)') < start.indexOf('coachBegin()'));
});
