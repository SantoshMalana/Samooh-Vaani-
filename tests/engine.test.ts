// @ts-nocheck
// Run with: npx tsx tests/engine.test.ts
// Full meetings driven by scripted transcripts. No browser, no microphone.
import assert from 'node:assert';
import { Meeting } from '../core/engine';
import * as L from '../core/ledger';

// A script item is a string (what was heard), an array (several alternatives),
// null (silence), or a function (run a side effect, then take the next item).
class FakeIO {
  constructor(script) { this.script = script.slice(); this.spoken = []; this.options = []; this.fallback = false; this.fallbackSeen = false; }
  async speak(p, o) { this.spoken.push(p.show); this.options.push(o || {}); }
  async listen() {
    if (!this.script.length) { this.engine.paused = true; return { ok: false, error: 'aborted' }; }
    const x = this.script.shift();
    if (typeof x === 'function') { x(); return this.listen(); }
    if (x === null) return { ok: false, error: 'no-speech' };
    return { ok: true, alternatives: Array.isArray(x) ? x : [x] };
  }
  render() {}
  heard() {}
  cancel() {}
  voiceOk() { return true; }
  setFallback(on) { this.fallback = on; if (on) this.fallbackSeen = true; }
  said(part) { return this.spoken.some((s) => s.includes(part)); }
}
class FakeStore {
  constructor() { this.saved = null; this.fail = false; }
  save(s) { if (this.fail) return false; this.saved = JSON.parse(JSON.stringify(s)); return true; }
}
async function runMeeting(script, state) {
  const io = new FakeIO(script), store = new FakeStore();
  let clock = Date.parse('2026-11-30T10:00:00Z');
  const engine = new Meeting({ io, store, state, now: () => (clock += 1000) });
  io.engine = engine;
  await engine.begin();
  return { io, store, engine, s: engine.s };
}
const loan = (s, id) => L.loanAfter(s.members.find((m) => m.id === id), s.entries[id]);

const HAPPY = [
  'meeting shuru karo',
  'bachat sau, kisht paanch sau', 'haan',          // Sunita
  'बचत सौ', 'sahi hai',                            // Rekha
  'bachat do sau', 'haan',                         // Meena
  'bachat sau kisht ek hazaar', 'theek hai',       // Pushpa
  'bachat sau, naya loan do hazaar', 'haan',       // Kamla
];
// Savings 600 + repayments 1,500 - new loans 2,000 on top of 2,000 opening cash.
const EXPECTED = 2100;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('1. happy path: five members, cash matches, meeting closes', async () => {
  const { s, io } = await runMeeting(HAPPY.concat(['do hazaar ek sau', 'meeting khatam karo', 'haan']));
  assert.strictEqual(s.status, 'summary');
  assert.strictEqual(Object.keys(s.entries).length, 5);
  assert.deepStrictEqual([s.entries.sunita.savings, s.entries.sunita.repayment], [100, 500]);
  assert.strictEqual(loan(s, 'sunita'), 4500);
  assert.strictEqual(loan(s, 'pushpa'), 2500);
  assert.strictEqual(loan(s, 'kamla'), 2000);
  assert.strictEqual(s.cash.expected, EXPECTED);
  assert.strictEqual(s.cash.status, 'match');
  assert.strictEqual(s.corrections.length, 0);
  assert.ok(io.said('सुनीता: बचत 100, किस्त 500। लोन बाकी 4,500। सही है?'));
  assert.ok(io.said('हिसाब मिल गया।'));
  assert.ok(s.closedAt);
});

test('2. a correction replaces the value and is logged', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'bachat sau, kisht paanch sau', 'nahi, kisht chaar sau', 'haan']);
  assert.strictEqual(s.entries.sunita.repayment, 400);
  assert.strictEqual(s.entries.sunita.savings, 100);
  assert.strictEqual(loan(s, 'sunita'), 4600);
  assert.strictEqual(s.corrections.length, 1);
  assert.deepStrictEqual([s.corrections[0].field, s.corrections[0].from, s.corrections[0].to], ['repayment', 500, 400]);
  assert.ok(io.said('किस्त 400'));
});

test('2b. a bare no asks what is wrong; two corrections in a row both replace', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'bachat sau, kisht paanch sau', 'nahi', 'kisht teen sau', 'kisht galat, do sau', 'sahi hai']);
  assert.ok(io.said('क्या गलत है?'));
  assert.strictEqual(s.entries.sunita.repayment, 200);
  assert.strictEqual(s.corrections.length, 2);
});

test('2c. a yes that restates the same amounts is a yes; "dobara" repeats the line', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'bachat sau, kisht paanch sau', 'dobara', 'haan, bachat sau, kisht paanch sau']);
  assert.strictEqual(s.entries.sunita.repayment, 500);
  assert.strictEqual(s.corrections.length, 0);
  assert.strictEqual(io.spoken.filter((x) => x.startsWith('सुनीता: बचत 100')).length, 2);
});

test('3. absent and present-with-nothing are different', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'nahi aayi', 'kuch nahi', 'haan']);
  assert.strictEqual(s.attendance.sunita, 'absent');
  assert.strictEqual(s.entries.sunita, undefined);
  assert.strictEqual(s.attendance.rekha, 'present');
  assert.deepStrictEqual([s.entries.rekha.savings, s.entries.rekha.repayment], [0, 0]);
  assert.strictEqual(s.attendance.meena, undefined); // still pending
  assert.ok(io.said('रेखा: आज कुछ नहीं।'));
});

test('4. a balance question interrupts without changing anything', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'bachat sau, kisht paanch sau', 'haan',
    'Sunita ka loan kitna baaki hai', 'bachat sau', 'mera kitna loan baaki hai', 'Sunita', 'haan']);
  assert.ok(io.said('सुनीता जी, आपका लोन 4,500 रुपये बाकी है।'));
  assert.ok(io.said('आपका नाम?'));
  assert.deepStrictEqual(Object.keys(s.entries), ['sunita', 'rekha']);
  assert.strictEqual(s.entries.rekha.savings, 100);
  // Rekha was called again after the question was answered.
  assert.ok(io.spoken.filter((x) => x === 'रेखा जी, बोलिए।').length >= 2);
});

test('4b. private mode speaks the balance quietly and keeps it off the screen', async () => {
  const io = new FakeIO(['meeting shuru karo', 'Sunita ka loan kitna baaki hai']);
  const engine = new Meeting({ io, store: new FakeStore(), now: () => 1764500000000 });
  io.engine = engine;
  engine.s.privateMode = true;
  await engine.begin();
  const i = io.spoken.findIndex((x) => x.includes('आपका लोन'));
  assert.ok(io.said('फ़ोन कान के पास ले जाइए।'));
  assert.strictEqual(io.options[i].hidden, true);
  assert.ok(io.options[i].volume < 0.5);
});

test('5. two failures open the touch controls; a success closes them', async () => {
  let duringFailure = null;
  const { s, io } = await runMeeting(['meeting shuru karo', null, null, function () { duringFailure = this; }, 'bachat 100', 'haan']);
  assert.strictEqual(io.fallbackSeen, true);
  assert.strictEqual(io.fallback, false);
  assert.strictEqual(s.entries.sunita.savings, 100);
  assert.ok(io.said('आवाज़ नहीं आई'));
});

test('6. a shortage with a confirmed reason stays a shortage', async () => {
  const { s, io } = await runMeeting(HAPPY.concat(['unnis sau', 'chai aur nashte mein kharch hue', 'haan', 'meeting khatam karo', 'haan']));
  assert.strictEqual(s.status, 'summary');
  assert.strictEqual(s.cash.status, 'short');
  assert.strictEqual(s.cash.difference, -200);
  assert.strictEqual(s.cash.reason, 'chai aur nashte mein kharch hue');
  assert.ok(io.said('200 रुपये कम हैं। कारण बताइए।'));
  assert.ok(io.said('आपने कारण बताया'));
});

test('6b. a surplus is announced as more, and a recount can clear it', async () => {
  const { s, io } = await runMeeting(HAPPY.concat(['do hazaar teen sau', 'do hazaar ek sau', 'meeting khatam karo', 'haan']));
  assert.ok(io.said('200 रुपये ज़्यादा हैं।'));
  assert.strictEqual(s.cash.status, 'match');
  assert.strictEqual(s.status, 'summary');
});

test('6c. a mismatch cannot be closed by a command; it needs a reason', async () => {
  const { s } = await runMeeting(HAPPY.concat(['unnis sau', 'meeting khatam karo', 'haan']));
  assert.strictEqual(s.status, 'meeting');
  assert.strictEqual(s.stage, 'mismatch');
  assert.strictEqual(s.cash.reason, '');
});

test('7. a shortage fixed by reopening an entry recalculates the cash check', async () => {
  const { s, io } = await runMeeting(HAPPY.concat(['do hazaar', 'Sunita ki entry badlo',
    'bachat sau, kisht chaar sau', 'haan', 'do hazaar', 'meeting khatam karo', 'haan']));
  assert.strictEqual(s.status, 'summary');
  assert.strictEqual(s.entries.sunita.repayment, 400);
  assert.strictEqual(s.cash.expected, 2000);
  assert.strictEqual(s.cash.status, 'match');
  const c = s.corrections.find((x) => x.stage === 'reopen');
  assert.deepStrictEqual([c.memberId, c.field, c.from, c.to], ['sunita', 'repayment', 500, 400]);
  assert.strictEqual(s.memberIndex, 5); // the other members were not asked again
});

test('8. a refresh during readback replays it and needs a fresh yes', async () => {
  const first = await runMeeting(['meeting shuru karo', 'bachat sau, kisht paanch sau']);
  assert.strictEqual(first.store.saved.draft.memberId, 'sunita');
  assert.strictEqual(first.store.saved.entries.sunita, undefined); // not saved without a yes
  const second = await runMeeting(['haan', 'bachat sau', 'haan'], JSON.parse(JSON.stringify(first.store.saved)));
  assert.ok(second.io.spoken[0].startsWith('सुनीता: बचत 100, किस्त 500'));
  assert.strictEqual(second.s.entries.sunita.repayment, 500);
  assert.strictEqual(second.s.entries.rekha.savings, 100);
});

test('9. a failed save stops the meeting before it says the entry is recorded', async () => {
  const io = new FakeIO(['meeting shuru karo', 'bachat sau', function () { store.fail = true; }, 'haan', 'bachat sau']);
  const store = new FakeStore();
  const engine = new Meeting({ io, store, now: () => 1764500000000 });
  io.engine = engine;
  await engine.begin();
  assert.strictEqual(engine.halted, true);
  assert.ok(!io.said('दर्ज हो गया।'));
  assert.ok(io.said('दर्ज नहीं हो पाया।'));
  assert.strictEqual(store.saved.entries.sunita, undefined);
});

test('10. limits: 50,001 and a repayment above the loan are refused', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'bachat 50001', 'bachat 50000', 'haan',
    'kuch nahi', 'haan', 'kisht sau', 'bachat sau', 'haan']);
  assert.ok(io.said('यह रकम ज़्यादा लग रही है।'));
  assert.strictEqual(s.entries.sunita.savings, 50000);
  assert.strictEqual(s.entries.meena.repayment, 0); // Meena has no loan to repay
  assert.strictEqual(s.entries.meena.savings, 100);
});

test('11. a field with no amount, and an amount with no field, are asked about', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'kisht', 'paanch sau', 'haan', 'do sau', 'bachat', 'haan']);
  assert.ok(io.said('किस्त कितनी?'));
  assert.strictEqual(s.entries.sunita.repayment, 500);
  assert.ok(io.said('200 रुपये किस लिए हैं?'));
  assert.strictEqual(s.entries.rekha.savings, 200);
});

test('12. a bare "loan" is never assumed to be a new loan', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'loan paanch sau', 'kisht', 'haan', 'loan ek hazaar', 'naya loan', 'haan']);
  assert.ok(io.said('यह नया लोन है या किस्त?'));
  assert.strictEqual(s.entries.sunita.repayment, 500);
  assert.strictEqual(s.entries.sunita.newLoan, 0);
  assert.strictEqual(s.entries.rekha.newLoan, 1000);
});

test('13. alternatives that disagree on the amount are not guessed', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', ['bachat paanch sau', 'bachat pachas'], 'bachat paanch sau', 'haan']);
  assert.ok(io.said('रकम फिर से बोलिए।'));
  assert.strictEqual(s.entries.sunita.savings, 500);
});

test('14. the meeting cannot be closed before the cash check', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'meeting khatam karo', 'bachat sau', 'haan']);
  assert.ok(io.said('पहले सबकी एंट्री और हिसाब पूरा करना होगा।'));
  assert.strictEqual(s.status, 'meeting');
  assert.strictEqual(s.entries.sunita.savings, 100);
});

test('15. the first words must start the meeting', async () => {
  const { s, io } = await runMeeting(['bachat sau', 'meeting shuru karo', 'bachat sau', 'haan']);
  assert.ok(io.said('बोलिए: मीटिंग शुरू करो।'));
  assert.strictEqual(s.entries.sunita.savings, 100);
});

// ---- a yes must be clear, and must come from the rules ---------------------------
// A stand-in language model: it reads every sentence it is given as "yes".
const yesModel = async (text) => ({ text, intent: 'yes', memberId: null, fields: {}, missing: [], unassigned: [], conflicts: [],
  pureAmount: false, badAmount: false, words: new Set(['haan']), source: 'ai' });
async function runWithModel(script, understand) {
  const io = new FakeIO(script), store = new FakeStore();
  let clock = Date.parse('2026-11-30T10:00:00Z');
  const engine = new Meeting({ io, store, understand, now: () => (clock += 1000) });
  io.engine = engine;
  await engine.begin();
  return { io, store, engine, s: engine.s };
}

test('16. noise heard as "haa hee" does not confirm an entry', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'bachat sau, kisht paanch sau', 'haa hee', 'पीड़ पीड़']);
  assert.strictEqual(s.entries.sunita, undefined);
  assert.strictEqual(s.draft.repayment, 500); // still waiting for a real yes
  assert.ok(io.spoken.filter((x) => x.includes('सुनीता: बचत 100, किस्त 500')).length >= 3); // read back each time
});

test('17. a yes guessed by the language model never saves', async () => {
  const { s, io } = await runWithModel(['meeting shuru karo', 'bachat sau, kisht paanch sau', 'haa hee', 'haan'], yesModel);
  assert.ok(io.said('साफ़ बोलिए: हाँ या नहीं।'));
  assert.strictEqual(s.entries.sunita.repayment, 500); // saved only after the clear "haan"
  assert.strictEqual(io.spoken.filter((x) => x === 'दर्ज हो गया।').length, 1);
});

test('18. a yes guessed by the model does not confirm a cash reason', async () => {
  const { s } = await runWithModel(HAPPY.concat(['unnis sau', 'chai mein kharch hue', 'umm theek lagta', 'chai mein kharch hue', 'haan']), yesModel);
  assert.strictEqual(s.stage, 'closing');
  assert.strictEqual(s.cash.reason, 'chai mein kharch hue');
});

test('19. closing needs a spoken yes; "nahi" keeps the meeting open', async () => {
  const { s, io } = await runMeeting(HAPPY.concat(['do hazaar ek sau', 'meeting khatam karo', 'nahi']));
  assert.ok(io.said('मीटिंग बंद होने के बाद कोई बदलाव नहीं होगा।'));
  assert.strictEqual(s.status, 'meeting');
  assert.strictEqual(s.stage, 'closing');
  assert.strictEqual(s.closedAt, null);
});

test('20. "haan, khatam karo" closes; "khatam mat karo" does not', async () => {
  const a = await runMeeting(HAPPY.concat(['do hazaar ek sau', 'meeting khatam karo', 'haan, khatam karo']));
  assert.strictEqual(a.s.status, 'summary');
  const b = await runMeeting(HAPPY.concat(['do hazaar ek sau', 'meeting khatam karo', 'khatam mat karo']));
  assert.strictEqual(b.s.status, 'meeting');
});

test('21. a reopen request at the closing question reopens the entry', async () => {
  const { s } = await runMeeting(HAPPY.concat(['do hazaar ek sau', 'meeting khatam karo', 'Sunita ki entry badlo', 'bachat sau, kisht chaar sau', 'haan']));
  assert.strictEqual(s.status, 'meeting');
  assert.strictEqual(s.entries.sunita.repayment, 400);
  assert.strictEqual(s.stage, 'cash'); // the cash is counted again after a change
});

test('23. a closing reply with other words in it does not lock the meeting', async () => {
  const { s, io } = await runMeeting(HAPPY.concat(['do hazaar ek sau', 'meeting khatam karo', 'ruko, band karne se pehle Sunita ka dekh lo']));
  assert.strictEqual(s.status, 'meeting');
  assert.ok(io.spoken.filter((x) => x.includes('मीटिंग खत्म करने के लिए बोलिए')).length >= 2); // asked again
});

test('24. guessed yeses count as failures, so the touch buttons open', async () => {
  const { s, io } = await runWithModel(['meeting shuru karo', 'bachat sau', 'haa hee', 'haa hee'], yesModel);
  assert.strictEqual(io.fallbackSeen, true);
  assert.strictEqual(s.entries.sunita, undefined);
});

test('25. an unclear reply to a readback asks for haan or nahi, not "could not hear"', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'bachat sau', 'पीड़ पीड़', 'हाँ जी, सही लिखा है']);
  assert.ok(io.said('साफ़ बोलिए: हाँ या नहीं।'));
  assert.ok(!io.said('आवाज़ नहीं आई'));
  assert.strictEqual(s.entries.sunita.savings, 100);
});

test('26. unclear confirmations of a cash reason add up to the touch buttons', async () => {
  const { s, io } = await runMeeting(HAPPY.concat(['unnis sau', 'chai mein kharch hue', 'पीड़ पीड़', 'chai mein kharch hue', 'पीड़ पीड़']));
  assert.strictEqual(io.fallbackSeen, true);
  assert.strictEqual(s.cash.reason, '');
});

test('27. words heard but no entry in them: "samajh nahi aaya", never "aawaz nahi aayi"', async () => {
  const { s, io } = await runMeeting(['meeting shuru karo', 'मैं रेखा बात कर रहा हूं आवाज आ रही है मेरा', 'bachat sau', 'haan']);
  assert.ok(io.said('समझ नहीं आया। ऐसे बोलिए: बचत सौ, किस्त पाँच सौ।'));
  assert.ok(!io.said('आवाज़ नहीं आई'));
  assert.strictEqual(s.entries.sunita.savings, 100);
});

test('28. real silence still says "aawaz nahi aayi"', async () => {
  const { io } = await runMeeting(['meeting shuru karo', null, 'bachat sau', 'haan']);
  assert.ok(io.said('आवाज़ नहीं आई, फ़ोन पास लाकर फिर से बोलिए।'));
});

test('22. Whisper spellings: "बचट 100 रुपे" is savings', async () => {
  const { s } = await runMeeting(['meeting shuru karo', 'बचट 100 रुपे, किस्त 500 रुपे', 'हाँ जी']);
  assert.deepStrictEqual([s.entries.sunita.savings, s.entries.sunita.repayment], [100, 500]);
});

(async () => {
  let passed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed += 1; } catch (e) { console.error('FAILED: ' + name + '\n', e); process.exitCode = 1; }
  }
  console.log('engine tests passed: ' + passed + ' of ' + tests.length);
})();
