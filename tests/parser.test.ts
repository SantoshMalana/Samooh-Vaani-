// @ts-nocheck
// Run with: npx tsx tests/parser.test.ts
import assert from 'node:assert';
import * as P from '../core/parser';

const roster = P.prepareRoster([
  { id: 'sunita', aliases: ['sunita', 'सुनीता'] },
  { id: 'rekha', aliases: ['rekha', 'रेखा'] },
  { id: 'meena', aliases: ['meena', 'mina', 'मीना'] },
]);
const parse = (t) => P.parse(t, roster);
let n = 0;
function check(name, fn) { fn(); n++; }
function entry(text, fields) {
  check(text, () => {
    const r = parse(text);
    assert.strictEqual(r.intent, 'entry', text + ' -> intent ' + r.intent);
    assert.deepStrictEqual(r.fields, fields, text);
    assert.deepStrictEqual(r.missing, [], text + ' missing');
    assert.deepStrictEqual(r.unassigned, [], text + ' unassigned');
  });
}
function amount(text, value) {
  check(text, () => {
    const r = parse(text);
    assert.strictEqual(r.intent, 'amount', text + ' -> intent ' + r.intent);
    assert.deepStrictEqual(r.unassigned, [value], text);
    assert.strictEqual(r.pureAmount, true, text + ' pureAmount');
  });
}
function intent(text, expected) {
  check(text, () => assert.strictEqual(parse(text).intent, expected, text + ' -> ' + parse(text).intent));
}

// Entries in Roman Hindi, Devanagari, digits and mixed English.
entry('bachat sau, kisht paanch sau', { savings: 100, repayment: 500 });
entry('बचत सौ, किश्त 500', { savings: 100, repayment: 500 });
entry('बचत सौ किस्त पाँच सौ', { savings: 100, repayment: 500 });
entry('बचत सौ किस्त पांच सौ', { savings: 100, repayment: 500 });
entry('saving sau, kisht five hundred', { savings: 100, repayment: 500 });
entry('bachat 100 kisht 500', { savings: 100, repayment: 500 });
entry('बचत १०० किस्त ५००', { savings: 100, repayment: 500 });
entry('naya loan do hazaar paanch sau', { newLoan: 2500 });
entry('नया लोन दो हज़ार', { newLoan: 2000 });
entry('jurmana das', { fine: 10 });
entry('bachat sau, kisht paanch sau, naya loan do hazaar, jurmana das', { savings: 100, repayment: 500, newLoan: 2000, fine: 10 });
entry('sau bachat', { savings: 100 });
entry('loan kisht five hundred', { repayment: 500 });
entry('kisht 2,000 rupaye', { repayment: 2000 });
entry('do hazaar ka loan chahiye', { newLoan: 2000 });

// Amount grammar.
amount('sau', 100);
amount('paanch sau', 500);
amount('do hazaar', 2000);
amount('paanch hazaar saat sau', 5700);
amount('dedh sau', 150);
amount('dedh hazaar', 1500);
amount('dhai sau', 250);
amount('sava sau', 125);
amount('saadhe teen sau', 350);
amount('paune do hazaar', 1750);
amount('ek sau bees', 120);
amount('do hazaar paanch sau', 2500);
amount('du hajaar', 2000);
amount('paach so', 500);
amount('paanch hundred', 500);
amount('five thousand seven hundred', 5700);
amount('twenty five', 25);
amount('डेढ़ सौ', 150);
amount('ढाई सौ', 250);
amount('साढ़े तीन सौ', 350);
amount('पौने दो हजार', 1750);
amount('चार हज़ार सात सौ', 4700);
amount('4700', 4700);
amount('४७००', 4700);
amount('4,700 rupaye', 4700);
amount('ek lakh', 100000);

// Intents.
intent('meeting shuru karo', 'start');
intent('मीटिंग शुरू करो', 'start');
intent('meeting khatam karo', 'end');
intent('मीटिंग खत्म करो', 'end');
intent('haan', 'yes');
intent('sahi hai', 'yes');
intent('theek hai', 'yes');
intent('हाँ सही है', 'yes');
intent('ji', 'yes');
intent('nahi', 'no');
intent('galat hai', 'no');
intent('नहीं', 'no');
intent('theek nahi hai', 'no');
intent('kuch nahi', 'nothing');
intent('aaj kuch nahi', 'nothing');
intent('कुछ नहीं', 'nothing');
intent('nahi aayi', 'absent');
intent('नहीं आई', 'absent');
intent('gair haazir', 'absent');
intent('mera kitna loan baaki hai', 'balance');
intent('मेरा कितना लोन बाकी है', 'balance');
intent('asdf qwer', 'unknown');
intent('', 'unknown');

check('correction with a no word is an entry', () => {
  const r = parse('nahi, kisht chaar sau');
  assert.strictEqual(r.intent, 'entry');
  assert.deepStrictEqual(r.fields, { repayment: 400 });
});
check('kisht galat chaar sau', () => {
  const r = parse('kisht galat, chaar sau');
  assert.strictEqual(r.intent, 'entry');
  assert.deepStrictEqual(r.fields, { repayment: 400 });
});
check('balance question names the member and carries no money', () => {
  const r = parse('Sunita ka loan kitna baaki hai');
  assert.strictEqual(r.intent, 'balance');
  assert.strictEqual(r.memberId, 'sunita');
  assert.deepStrictEqual(r.fields, {});
});
check('reopen names the member', () => {
  const r = parse('Sunita ki entry badlo');
  assert.strictEqual(r.intent, 'reopen');
  assert.strictEqual(r.memberId, 'sunita');
  assert.strictEqual(parse('सुनीता की एंट्री बदलो').memberId, 'sunita');
});
check('a name on its own', () => {
  const r = parse('Rekha');
  assert.strictEqual(r.intent, 'name');
  assert.strictEqual(r.memberId, 'rekha');
});
check('field word with no amount is missing', () => {
  const r = parse('kisht');
  assert.strictEqual(r.intent, 'entry');
  assert.deepStrictEqual(r.missing, ['repayment']);
});
check('one field has an amount, one does not', () => {
  const r = parse('bachat sau, kisht');
  assert.deepStrictEqual(r.fields, { savings: 100 });
  assert.deepStrictEqual(r.missing, ['repayment']);
});
check('bare loan with an amount is unclear', () => {
  const r = parse('loan paanch sau');
  assert.strictEqual(r.intent, 'entry');
  assert.strictEqual(r.loanUnclear, 500);
  assert.deepStrictEqual(r.fields, {});
});
check('the same field with two different amounts is a conflict', () => {
  const r = parse('kisht paanch sau kisht chaar sau');
  assert.deepStrictEqual(r.conflicts, ['repayment']);
});
check('the same field said twice with the same amount is fine', () => {
  const r = parse('kisht paanch sau kisht paanch sau');
  assert.deepStrictEqual(r.conflicts, []);
  assert.deepStrictEqual(r.fields, { repayment: 500 });
});
check('two digit strings are two amounts', () => {
  assert.deepStrictEqual(parse('100 500').unassigned, [100, 500]);
});
check('a modifier with no scale is not an amount', () => {
  const r = parse('dedh');
  assert.strictEqual(r.badAmount, true);
  assert.notStrictEqual(r.intent, 'amount');
});
check('a reason that contains a number is not a pure amount', () => {
  const r = parse('do sau rupaye chai mein kharch hue');
  assert.strictEqual(r.pureAmount, false);
});
check('"do" after a helper verb is not the number two', () => {
  assert.deepStrictEqual(parse('naya loan de do do hazaar').fields, { newLoan: 2000 });
  assert.deepStrictEqual(parse('नया लोन दे दो दो हज़ार').fields, { newLoan: 2000 });
  assert.strictEqual(parse('Sunita ki entry badal do').intent, 'reopen');
  assert.deepStrictEqual(parse('bachat do sau').fields, { savings: 200 });
});
check('repeat', () => {
  assert.strictEqual(parse('dobara boliye').intent, 'repeat');
  assert.strictEqual(parse('फिर से').intent, 'repeat');
});
check('plural and oblique field words', () => {
  assert.deepStrictEqual(parse('किस्तें पाँच सौ').fields, { repayment: 500 });
  assert.deepStrictEqual(parse('jurmane ke das rupaye').fields, { fine: 10 });
});
check('more yes words', () => {
  assert.strictEqual(parse('bilkul sahi').intent, 'yes');
  assert.strictEqual(parse('जी हाँ').intent, 'yes');
});
check('zero', () => assert.deepStrictEqual(parse('bachat zero').fields, { savings: 0 }));

// What Whisper actually wrote for clearly spoken Hindi (measured on Groq).
entry('बचट 100 रुपे, किस्त 500 रुपे', { savings: 100, repayment: 500 });
entry('आपकी बचचत 100 रुपिये', { savings: 100 });
entry('बचत सो, किस्त पांच सो।', { savings: 100, repayment: 500 });
entry('जुरमाना 50', { fine: 50 });
entry('जुर्माना पचास', { fine: 50 });

// A yes must be unmistakable: yes words, names and fillers only.
intent('haa hee', 'unknown');          // Whisper hearing a fake microphone's noise
intent('पीड़ पीड़', 'unknown');         // ... a beep
intent('सब्सक्राइब देखेंगे', 'unknown'); // ... white noise
intent('हाँ ठीक है दीदी', 'yes');
intent('haan didi, aapne sahi bola', 'yes');
intent('bilkul theek bola aapne', 'yes');
intent('हाँ सुनीता जी', 'yes');
intent('हां जी', 'yes');
intent('हाँ।', 'yes');
intent('ok', 'yes');
intent('haan sau rupaye ka kya', 'amount'); // money in it: not a bare yes
// Natural confirmations a reviewer found rejected by the first strict version.
['अच्छा ठीक है', 'achha theek hai', 'चलो ठीक है', 'हाँ जी, सही लिखा है।', 'हाँ सही बताया', 'हाँ सही सुना', 'हाँ, लिख दीजिए',
  'हाँ सही है, सेव कर दो', 'yeh sahi hai', 'thik h', 'sahi he', 'हम्म हाँ', 'हाँ, बढ़िया', 'हाँ सही है मैडम', 'हाँ, सही है। धन्यवाद।',
  'हाँ बहनजी', 'हाँ भैया', 'हाँ, बराबर है', 'हाँ सही है, लिख लीजिए', 'haan darj karo',
].forEach((t) => intent(t, 'yes'));
intent('हाँ ही', 'unknown'); // "ही" stays out of the fillers: "haa hee" was noise
check('clear: every word known, no amount', () => {
  assert.strictEqual(parse('haan, khatam karo').clear, true);
  assert.strictEqual(parse('ruko, band karne se pehle Sunita ka dekh lo').clear, false);
  assert.strictEqual(parse('bachat sau').clear, false);
});
check('"mat" is a no word', () => {
  assert.strictEqual(parse('khatam mat karo').words.has('nahi'), true);
  assert.strictEqual(parse('badlo mat').intent, 'no');
});

// Spoken Hindi for readback.
const words = { 0: 'शून्य', 10: 'दस', 100: 'एक सौ', 500: 'पाँच सौ', 1500: 'एक हज़ार पाँच सौ',
  1750: 'एक हज़ार सात सौ पचास', 4500: 'चार हज़ार पाँच सौ', 4700: 'चार हज़ार सात सौ',
  50000: 'पचास हज़ार', 100000: 'एक लाख', 2025: 'दो हज़ार पच्चीस' };
Object.keys(words).forEach((k) => check('words ' + k, () => assert.strictEqual(P.toHindiWords(Number(k)), words[k])));
check('spoken words parse back to the same number', () => {
  [1, 7, 10, 19, 25, 50, 99, 100, 125, 350, 999, 1000, 1750, 4500, 5700, 12345, 50000].forEach((v) => {
    assert.deepStrictEqual(parse(P.toHindiWords(v)).unassigned, [v], 'round trip ' + v);
  });
});

console.log('parser tests passed: ' + n);
