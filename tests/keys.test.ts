// @ts-nocheck
// Run with: npx tsx tests/keys.test.ts
// Key rotation: round robin, skipping keys the service rejected or throttled.
import assert from 'node:assert';
import { KeyRing, mask } from '../server/keys';
import { KeyNotSet, Upstream } from '../server/errors';

let n = 0;
const check = async (name, fn) => { await fn(); n++; };

await check('an empty ring reports key not set', async () => {
  await assert.rejects(new KeyRing('tts', []).use(async () => 1), KeyNotSet);
});

await check('keys are used in turn', async () => {
  const ring = new KeyRing('x', ['a', 'b', 'c']);
  const used = [];
  for (let i = 0; i < 7; i++) await ring.use(async (k) => { used.push(k); });
  assert.deepStrictEqual(used, ['a', 'b', 'c', 'a', 'b', 'c', 'a']);
});

await check('duplicates and blanks are dropped', async () => {
  const ring = new KeyRing('x', ['a', ' a ', '', 'b']);
  assert.strictEqual(ring.size, 2);
});

await check('a throttled key is skipped and the call retried with the next key', async () => {
  const ring = new KeyRing('x', ['a', 'b', 'c']);
  const used = [];
  const call = async (k) => { used.push(k); if (k === 'a') throw new Upstream('svc', 429, 'slow down'); return k; };
  assert.strictEqual(await ring.use(call), 'b');
  assert.strictEqual(ring.available, 2);
  assert.strictEqual(await ring.use(call), 'c');
  assert.strictEqual(await ring.use(call), 'b');
  assert.deepStrictEqual(used, ['a', 'b', 'c', 'b']);
});

await check('a rejected key is skipped too', async () => {
  const ring = new KeyRing('x', ['bad', 'good']);
  const call = async (k) => { if (k === 'bad') throw new Upstream('svc', 401, 'invalid key'); return k; };
  assert.strictEqual(await ring.use(call), 'good');
  assert.strictEqual(await ring.use(call), 'good');
});

await check('other errors are not retried', async () => {
  const ring = new KeyRing('x', ['a', 'b']);
  let calls = 0;
  await assert.rejects(ring.use(async () => { calls++; throw new Upstream('svc', 500, 'broken'); }), Upstream);
  await assert.rejects(ring.use(async () => { calls++; throw new Error('network'); }), /network/);
  assert.strictEqual(calls, 2);
});

await check('when every key is refused the last error is reported', async () => {
  const ring = new KeyRing('x', ['a', 'b']);
  let calls = 0;
  await assert.rejects(ring.use(async () => { calls++; throw new Upstream('svc', 429, 'slow down'); }), Upstream);
  assert.strictEqual(calls, 2);
  assert.strictEqual(ring.available, 0);
});

await check('keys are never printed whole', async () => {
  assert.strictEqual(mask('sk_1234567890abcdef'), 'sk_123…cdef');
  assert.strictEqual(mask('short'), '****');
});

console.log('keys: ' + n + ' checks passed');
