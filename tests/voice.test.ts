// @ts-nocheck
// Run with: npx tsx tests/voice.test.ts
// Typed and tapped answers given while the app is speaking. The rule: such an
// answer may only answer the line that was playing when it was given. It must
// never reach a later line (a readback nobody has heard yet), and a double tap
// must never answer two questions.
import './window-shim';
import assert from 'node:assert';
import { Voice } from '../web/src/voice/voice';
import { Meeting } from '../core/engine';

const hooks = { onPhase() {}, onHard() {}, onListening() {}, onLevel() {}, onChange() {} };
const settledWithin = (p, ms) => Promise.race([p.then((r) => ({ r })), new Promise((res) => setTimeout(() => res(null), ms))]);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('1. an answer typed during a line answers the turn right after it', async () => {
  const v = new Voice(hooks);
  const speaking = v.speak('क');
  v.submitManual('bachat sau');
  assert.deepStrictEqual(v.queued(), ['bachat sau']);
  await speaking;
  const got = await settledWithin(v.listen('entry'), 200);
  assert.deepStrictEqual(got.r.alternatives, ['bachat sau']);
  assert.deepStrictEqual(v.queued(), []);
});

test('2. a second answer during the same line is not kept for the next line', async () => {
  const v = new Voice(hooks);
  const speaking = v.speak('क');
  v.submitManual('bachat sau');
  v.submitManual('haan'); // would otherwise confirm a readback not yet spoken
  assert.strictEqual(v.dropped, 'haan');
  await speaking;
  assert.deepStrictEqual((await settledWithin(v.listen('entry'), 200)).r.alternatives, ['bachat sau']);
  await v.speak('ख'); // the readback
  const confirm = await settledWithin(v.listen('confirm'), 800);
  assert.strictEqual(confirm, null); // the confirm turn is still waiting for a real answer
  v.cancel();
});

test('3. an answer given before a line starts is dropped when that line starts', async () => {
  const v = new Voice(hooks);
  await v.speak('क');
  v.submitManual('haan'); // no turn open, nothing speaking: e.g. while the app was thinking
  await v.speak('ख');     // a new line the answer could not have heard
  assert.deepStrictEqual(v.queued(), []);
  assert.strictEqual(v.dropped, 'haan');
  assert.strictEqual(await settledWithin(v.listen('confirm'), 800), null);
  v.cancel();
});

test('4. a double tap answers one question only', async () => {
  const v = new Voice(hooks);
  const turn = v.listen('end');
  v.submitManual('meeting khatam karo');
  v.submitManual('meeting khatam karo');
  assert.deepStrictEqual((await turn).alternatives, ['meeting khatam karo']);
  await v.speak('बंद करें?'); // the end confirmation
  assert.strictEqual(await settledWithin(v.listen('yesno'), 800), null);
  v.cancel();
});

test('5. a pause forgets a waiting answer', async () => {
  const v = new Voice(hooks);
  const speaking = v.speak('क');
  v.submitManual('haan');
  v.cancel();
  await speaking;
  assert.deepStrictEqual(v.queued(), []);
});

test('6. whole meeting: "bachat sau" + "haan" tapped during the call does not save Sunita unheard', async () => {
  const v = new Voice(hooks);
  let engine, tapped = false, listens = 0;
  const spoken = [];
  const io = {
    speak(p) {
      spoken.push(p.show);
      const done = v.speak(p.say.slice(0, 1)); // short lines keep the test quick
      if (!tapped && p.show.includes('सुनीता जी, बोलिए')) { tapped = true; v.submitManual('bachat sau'); v.submitManual('haan'); }
      return done;
    },
    async listen(c) {
      listens += 1;
      const r = await settledWithin(v.listen(c), 900);
      if (!r) { engine.paused = true; v.cancel(); return { ok: false, error: 'aborted' }; }
      return r.r;
    },
    render() {}, heard() {}, setFallback() {}, cancel() { v.cancel(); }, voiceOk() { return true; },
  };
  engine = new Meeting({ io, store: { save: () => true } });
  engine.s.status = 'meeting'; engine.s.stage = 'members'; engine.s.startedAt = 'x';
  await engine.start();
  assert.ok(spoken.some((x) => x.startsWith('सुनीता: बचत 100')), 'the entry was read back');
  assert.strictEqual(engine.s.entries.sunita, undefined); // not saved: nobody said yes after the readback
  assert.strictEqual(engine.s.draft.savings, 100);
});

(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed += 1; } catch (e) { console.error('FAILED: ' + name + '\n', e); process.exitCode = 1; }
  }
  console.log('voice tests passed: ' + passed + ' of ' + tests.length);
})();
