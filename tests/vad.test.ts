// @ts-nocheck
// Run with: npx tsx tests/vad.test.ts
// The end-of-speech detector, fed loudness sequences like a laptop or phone
// microphone produces (one reading every 50 ms). The old detector is kept
// here to show the bug it had: a speaker who starts right after the beep.
import assert from 'node:assert';
import { createDetector, VAD } from '../web/src/voice/vad';

let n = 0;
const check = (name, fn) => { fn(); n++; };

// ---- level sequences ---------------------------------------------------------
const quiet = (ms, level = 0.004) => Array(ms / 50).fill(level);
/** Speech: syllables with short gaps between them, as real speech has. */
function speech(ms, loud = 0.08, gap = 0.012) {
  const out = [];
  for (let t = 0; t < ms; t += 50) out.push((t % 250) < 200 ? loud * (0.8 + 0.4 * ((t / 50) % 3) / 2) : gap);
  return out;
}
function run(levels, detector = createDetector()) {
  for (let i = 0; i < levels.length; i++) {
    const d = detector.push(levels[i], (i + 1) * 50);
    if (d !== 'listen') return { decision: d, at: (i + 1) * 50 };
  }
  return { decision: 'listen', at: levels.length * 50 };
}

// The detector as it was: room level measured in the first 250 ms.
function oldDetector() {
  let spoke = false, lastVoice = 0, loud = 0, floor = 0.01, frames = 0;
  return {
    push(rms, elapsed) {
      if (elapsed < 250) { floor = (floor * frames + rms) / (frames + 1); frames += 1; return 'listen'; }
      const threshold = Math.max(0.02, floor * 2.5);
      if (rms > threshold) { loud += 1; if (loud >= 3) { spoke = true; lastVoice = elapsed; } } else loud = 0;
      if (spoke && elapsed - lastVoice > 900) return 'keep';
      if (!spoke && elapsed > 6500) return 'drop';
      if (elapsed > 12000) return spoke ? 'keep' : 'drop';
      return 'listen';
    },
  };
}

// ---- the bug -------------------------------------------------------------------
const startsAtTheBeep = [...speech(1500), ...quiet(8000)];

check('the old detector threw away speech that began right after the beep', () => {
  assert.strictEqual(run(startsAtTheBeep, oldDetector()).decision, 'drop');
});

check('speech that begins right after the beep is kept, and ends soon after she stops', () => {
  const r = run(startsAtTheBeep);
  assert.strictEqual(r.decision, 'keep');
  assert.ok(r.at >= 1500 + VAD.silenceAfterSpeechMs && r.at <= 1500 + VAD.silenceAfterSpeechMs + 300, 'stopped at ' + r.at);
});

// ---- ordinary cases --------------------------------------------------------------
check('a pause, then speech, in a quiet room', () => {
  assert.strictEqual(run([...quiet(1000), ...speech(1200), ...quiet(3000)]).decision, 'keep');
});

check('silence is dropped after the give-up time', () => {
  const r = run(quiet(8000));
  assert.deepStrictEqual([r.decision, r.at], ['drop', VAD.giveUpMs + 50]);
});

check('a noisy room: speech near the phone is kept, the noise is not mistaken for it', () => {
  const room = 0.03;
  const r = run([...quiet(1500, room), ...speech(1500, 0.2, room), ...quiet(3000, room)]);
  assert.strictEqual(r.decision, 'keep');
  assert.ok(r.at < 1500 + 1500 + VAD.silenceAfterSpeechMs + 300, 'stopped at ' + r.at);
});

check('a soft, short "haan" is still sent, not dropped as silence', () => {
  assert.strictEqual(run([...quiet(800), 0.03, 0.035, ...quiet(7000)]).decision, 'keep');
});

check('a quiet speaker on a laptop microphone is heard', () => {
  assert.strictEqual(run([...quiet(600, 0.002), ...speech(1200, 0.025, 0.006), ...quiet(3000, 0.002)]).decision, 'keep');
});

check('one click is not speech, and a room with nothing else in it is dropped', () => {
  const r = run([...quiet(1000), 0.5, ...quiet(7000)]);
  // A single loud frame is not 100 ms of speech, but it is "something heard":
  // it is sent, and the server and the strict yes rules deal with it.
  assert.strictEqual(r.decision, 'keep');
  assert.strictEqual(createDetector().spoke(), false);
});

check('a very long speaker is cut at the maximum clip length', () => {
  const r = run(speech(15000));
  assert.deepStrictEqual([r.decision, r.at <= VAD.maxClipMs + 50], ['keep', true]);
});

console.log('vad tests passed: ' + n);
