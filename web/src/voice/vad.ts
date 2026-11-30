/*
 * Deciding when the speaker has finished: a small energy-based detector.
 * It is fed one loudness reading (RMS, 0 to 1) every 50 ms while recording.
 *
 * The room's background level is the quietest moment of the last 1.5 s.
 * The old detector measured it in the first quarter second instead, so a
 * person who began speaking right after the beep had her own voice taken
 * as "the room", her speech never counted as louder than the room, and the
 * clip was thrown away as silence. Speech always has short gaps between
 * words, so the quietest recent moment is the room, whenever she starts.
 *
 * Pure and browser-free, so it can be tested with recorded level sequences.
 */
export const VAD = {
  frameMs: 50,
  /** The quietest moment in this window is taken as the room's background level. */
  floorWindowMs: 1500,
  /** Before the window has filled, the background is assumed no louder than this. */
  startFloor: 0.01,
  /** Speech must be this many times louder than the room... */
  ratio: 3,
  /** ...and at least this loud. */
  minLevel: 0.015,
  /** This long above the bar counts as speech, not a click. */
  speechMs: 100,
  /** This long below the bar after speech ends the clip. */
  silenceAfterSpeechMs: 900,
  /** Nobody clearly spoke by now: stop. */
  giveUpMs: 6500,
  /** Never record longer than this. */
  maxClipMs: 12000,
};

export type VadDecision = 'listen' | 'keep' | 'drop';

export function createDetector(o = VAD) {
  const history: number[] = [];
  const windowFrames = Math.max(1, Math.round(o.floorWindowMs / o.frameMs));
  let loudFrames = 0, spoke = false, lastVoice = 0, peak = 0;

  const floor = () => {
    const quietest = Math.min(...history);
    return history.length < windowFrames / 3 ? Math.min(o.startFloor, quietest) : quietest;
  };

  return {
    /** The bar speech has to clear right now. */
    threshold: () => Math.max(o.minLevel, floor() * o.ratio),
    spoke: () => spoke,
    /** Feed one reading taken `elapsed` ms after recording began. */
    push(level: number, elapsed: number): VadDecision {
      history.push(level);
      if (history.length > windowFrames) history.shift();
      peak = Math.max(peak, level);
      const bar = Math.max(o.minLevel, floor() * o.ratio);
      if (level > bar) {
        loudFrames += 1;
        if (loudFrames * o.frameMs >= o.speechMs) spoke = true;
        if (spoke) lastVoice = elapsed;
      } else {
        loudFrames = 0;
      }
      if (spoke && elapsed - lastVoice > o.silenceAfterSpeechMs) return 'keep';
      // Something was heard but never clearly cleared the bar (a soft, short
      // "haan"): send it anyway. The server and the strict rules decide what it
      // was; dropping it would tell her "I could not hear you" when she spoke.
      const heardSomething = peak > o.minLevel && peak > floor() * o.ratio;
      if (!spoke && elapsed > o.giveUpMs) return heardSomething ? 'keep' : 'drop';
      if (elapsed > o.maxClipMs) return spoke || heardSomething ? 'keep' : 'drop';
      return 'listen';
    },
  };
}
