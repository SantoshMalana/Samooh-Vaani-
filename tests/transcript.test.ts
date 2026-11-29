// @ts-nocheck
// Run with: npx tsx tests/transcript.test.ts
// Transcript cleaning. The invented texts below were really returned by
// Whisper on Groq for silence, a hum, a beep or white noise.
import assert from 'node:assert';
import { isInvented, clean, fromWhisper, promptTermsIn, VOCABULARY } from '../server/transcript';
import { parse } from '../core/parser';

let n = 0;
const check = (name, fn) => { fn(); n++; };

check('the prompt holds no yes, no or command word, so an echo can never confirm or end', () => {
  for (const w of ['हाँ', 'हां', 'नहीं', 'सही', 'ठीक', 'शुरू', 'खत्म', 'बंद']) assert.ok(!VOCABULARY.includes(w), w);
  assert.notStrictEqual(parse(VOCABULARY).intent, 'yes');
});

// Entirely invented: echoes of the prompt, and known video-ending phrases.
[
  VOCABULARY,
  'किस्त, जुर्माना, नया लोन, रुपये।', // a partial echo, as a hum produced
  'बचत, किस्त, जुर्माना',
  'सब्सक्राइब देखेंगे।', // white noise
  'Thank you for watching.',
  'वीडियो को लाइक करें',
].forEach((t) => check('invented: ' + t, () => assert.strictEqual(isInvented(t), true, t)));

// Real speech, including sentences full of field words, and replies made only of common words.
[
  'हाँ',
  'हाँ, सही है',
  'हाँ, सही है, मीटिंग खत्म करो',
  'नहीं, किस्त चार सौ',
  'मीटिंग खत्म करो',
  'बचत सौ, किस्त पाँच सौ रुपये',
  'बचत सौ, किस्त पाँच सौ, जुर्माना पचास, नया लोन दो हज़ार रुपये',
  'बचत 100, किस्त 500, जुर्माना 50',
  'बचत, किस्त, कुछ नहीं',
  'सुनीता जी, आपकी बचत सौ रुपये, किस्त पाँच सौ रुपये, अब लोन बाकी चार हजार पाँच सौ, सही है।',
  'चाय और नाश्ते में खर्च हुए',
].forEach((t) => check('spoken: ' + t, () => assert.strictEqual(isInvented(t), false, t)));

check('an invented ending is cut off and the real words are kept', () => {
  assert.strictEqual(clean('बचत सौ रुपये। Thank you for watching.'), 'बचत सौ रुपये।');
  assert.strictEqual(clean('हाँ, सही है। सब्सक्राइब करें'), 'हाँ, सही है।');
  assert.deepStrictEqual(parse(clean('बचत सौ रुपये। Thank you for watching.')).fields, { savings: 100 });
});

check('amounts with a thousands comma stay whole', () => {
  assert.strictEqual(clean('बचत 1,500'), 'बचत 1,500');
  assert.deepStrictEqual(parse(clean('बचत 1,500')).fields, { savings: 1500 });
});

check('prompt terms are counted once each', () => {
  assert.strictEqual(promptTermsIn('बचत बचत बचत'), 1);
  assert.strictEqual(promptTermsIn('नया लोन और किस्त'), 2);
});

check('segments Whisper rates as not speech are dropped', () => {
  const beep = { text: ' पीड़ पीड़', segments: [{ text: ' पीड़ पीड़', no_speech_prob: 0.625, avg_logprob: -0.356 }] };
  assert.strictEqual(fromWhisper(beep), '');
  const speech = { text: ' बचत सौ', segments: [{ text: ' बचत सौ', no_speech_prob: 0.003, avg_logprob: -0.05 }] };
  assert.strictEqual(fromWhisper(speech), 'बचत सौ');
  const mixed = { segments: [{ text: ' हाँ', no_speech_prob: 0.9 }, { text: ' नहीं, किस्त चार सौ', no_speech_prob: 0.01 }] };
  assert.strictEqual(fromWhisper(mixed), 'नहीं, किस्त चार सौ');
});

check('an invented segment after real speech keeps the speech', () => {
  const d = { segments: [{ text: ' बचत सौ रुपये', no_speech_prob: 0.1 }, { text: ' Thank you for watching.', no_speech_prob: 0.4 }] };
  assert.strictEqual(fromWhisper(d), 'बचत सौ रुपये');
});

check('an echo of the prompt becomes an empty transcript', () => {
  const hum = { segments: [{ text: ' किस्त, जुर्माना, नया लोन, रुपये।', no_speech_prob: 0.221, avg_logprob: -0.063 }] };
  assert.strictEqual(fromWhisper(hum), '');
});

check('plain json without segments still works', () => {
  assert.strictEqual(fromWhisper({ text: ' हाँ जी ' }), 'हाँ जी');
  assert.strictEqual(fromWhisper({}), '');
});

console.log('transcript tests passed: ' + n);
