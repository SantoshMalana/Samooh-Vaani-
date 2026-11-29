// @ts-nocheck
// Run with: npx tsx tests/understand.test.ts
// The language model's tool calls are checked before the engine ever sees them.
import assert from 'node:assert';
import { fromToolCall, TOOLS } from '../core/understanding';
import { Meeting } from '../core/engine';

const ids = ['sunita', 'rekha'];
let n = 0;
const check = (name, fn) => { fn(); n++; };

check('record_amounts maps to an entry', () => {
  const r = fromToolCall('record_amounts', { savings: 100, new_loan: 2000 }, ids, 'x');
  assert.strictEqual(r.intent, 'entry');
  assert.deepStrictEqual(r.fields, { savings: 100, newLoan: 2000 });
  assert.strictEqual(r.source, 'ai');
});
check('one bad amount rejects the whole proposal', () => {
  assert.strictEqual(fromToolCall('record_amounts', { savings: 100, repayment: 50001 }, ids, 'x'), null);
  assert.strictEqual(fromToolCall('record_amounts', { savings: -5 }, ids, 'x'), null);
  assert.strictEqual(fromToolCall('record_amounts', { savings: 100.5 }, ids, 'x'), null);
  assert.strictEqual(fromToolCall('record_amounts', { savings: '100' }, ids, 'x'), null);
  assert.strictEqual(fromToolCall('record_amounts', {}, ids, 'x'), null);
});
check('unknown members are refused', () => {
  assert.strictEqual(fromToolCall('reopen_entry', { member_id: 'someone-else' }, ids, 'x'), null);
  assert.strictEqual(fromToolCall('reopen_entry', { member_id: 'rekha' }, ids, 'x').memberId, 'rekha');
  assert.strictEqual(fromToolCall('ask_balance', { member_id: 'nobody' }, ids, 'x').memberId, null);
});
check('simple intents', () => {
  assert.strictEqual(fromToolCall('confirm', { yes: true }, ids, 'x').intent, 'yes');
  assert.strictEqual(fromToolCall('confirm', { yes: false }, ids, 'x').intent, 'no');
  assert.strictEqual(fromToolCall('confirm', {}, ids, 'x'), null);
  assert.strictEqual(fromToolCall('nothing_paid', {}, ids, 'x').intent, 'nothing');
  assert.strictEqual(fromToolCall('mark_absent', {}, ids, 'x').intent, 'absent');
  assert.strictEqual(fromToolCall('end_meeting', {}, ids, 'x').intent, 'end');
  assert.strictEqual(fromToolCall('not_understood', {}, ids, 'x'), null);
  assert.strictEqual(fromToolCall('delete_everything', {}, ids, 'x'), null);
  assert.deepStrictEqual(fromToolCall('say_amount', { amount: 2100 }, ids, 'x').unassigned, [2100]);
});
check('every tool has a schema', () => TOOLS.forEach((t) => assert.strictEqual(t.parameters.type, 'object')));

// The engine with a fake language model: it is asked only when the rules fail,
// and what it proposes still needs a spoken yes.
class FakeIO {
  constructor(script) { this.script = script.slice(); this.spoken = []; }
  async speak(p) { this.spoken.push(p.show); }
  async listen() {
    if (!this.script.length) { this.engine.paused = true; return { ok: false, error: 'aborted' }; }
    return { ok: true, alternatives: [this.script.shift()] };
  }
  render() {}
  heard() {}
  cancel() {}
  setFallback() {}
  voiceOk() { return true; }
}
async function run(script, understand) {
  const io = new FakeIO(script);
  const asked = [];
  const engine = new Meeting({ io, store: { save: () => true }, now: () => 1764500000000,
    understand: async (text, context) => { asked.push(text); return understand(text, context); } });
  io.engine = engine;
  await engine.begin();
  return { s: engine.s, io, asked };
}

(async () => {
  const messy = 'sunita ne aaj sau rupaye diye aur paanch sau chukaye';
  const proposal = () => fromToolCall('record_amounts', { savings: 100, repayment: 500 }, ['sunita'], messy);

  let r = await run(['meeting shuru karo', messy, 'haan'], proposal);
  assert.deepStrictEqual(r.asked, [messy]); // clear sentences never reached the model
  assert.strictEqual(r.s.entries.sunita.repayment, 500);
  assert.ok(r.io.spoken.some((x) => x.includes('सुनीता: बचत 100, किस्त 500')));
  n++;

  // Without a yes, the model's proposal is never saved.
  r = await run(['meeting shuru karo', messy], proposal);
  assert.strictEqual(r.s.entries.sunita, undefined);
  assert.strictEqual(r.s.draft.repayment, 500);
  n++;

  // A proposal that breaks the ledger rules is refused like any other entry.
  r = await run(['meeting shuru karo', messy, 'bachat sau', 'haan'], () => fromToolCall('record_amounts', { repayment: 9000 }, ['sunita'], messy));
  assert.ok(r.io.spoken.some((x) => x.includes('यह रकम ज़्यादा लग रही है')));
  assert.strictEqual(r.s.entries.sunita.repayment, 0);
  n++;

  // If the model fails or has nothing to say, the app behaves as it does
  // without one: the rules heard two amounts with no field, so it asks what
  // each one is for.
  r = await run(['meeting shuru karo', messy, 'bachat', 'kisht', 'haan'], () => { throw new Error('network down'); });
  assert.ok(r.io.spoken.some((x) => x.includes('100 रुपये किस लिए हैं?')));
  assert.deepStrictEqual([r.s.entries.sunita.savings, r.s.entries.sunita.repayment], [100, 500]);
  r = await run(['meeting shuru karo', messy, 'bachat', 'kisht', 'haan'], () => null);
  assert.deepStrictEqual([r.s.entries.sunita.savings, r.s.entries.sunita.repayment], [100, 500]);
  n++;

  console.log('understanding tests passed: ' + n);
})().catch((e) => { console.error(e); process.exit(1); });
