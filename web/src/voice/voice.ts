/*
 * Samooh Vaani - voice orchestrator
 * One turn is always: speak, wait for the end, pause, beep, then listen.
 * The app never listens while it is speaking, so it cannot hear itself.
 *
 * Two back ends sit behind the same two calls:
 *   AI speech      - ElevenLabs through the server, when a key is set
 *   built-in speech - the browser's own recogniser and voice, with no key
 * If the AI path fails mid-meeting, that turn falls back to the built-in path.
 * Keypad taps and typed text answer a turn through submitManual(), so the
 * engine cannot tell them apart from speech.
 */
import type { ListenResult } from '../../../core/types';
import { Hard, HardError, browserListen, browserSpeak, browserVoiceMode, browserRecognitionSupported, onVoicesChanged } from './browser';
import { cloudListen, cloudSpeak, cloudRecordingSupported, speechUrl } from './cloud';

export type Phase = 'idle' | 'speaking' | 'listening' | 'thinking';
export interface Features { stt: boolean; tts: boolean; understand: boolean }

export interface VoiceHooks {
  onPhase(phase: Phase): void;
  onHard(code: HardError | null): void;
  onListening(context: string | null): void;
  onLevel(level: number): void;
  onChange(): void;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A typed or tapped answer waits at most this long for its turn. */
const WAIT_TTL_MS = 30000;
/** Two TTS failures in a row switch the rest of the meeting to the device voice; one does not. */
const TTS_FAILS_TO_GIVE_UP = 2;

export class Voice {
  features: Features = { stt: false, tts: false, understand: false };
  providers: { stt: string; tts: string; understand: string } = { stt: 'browser', tts: 'browser', understand: 'rules' };
  /** The user's switch: use AI services when they are available. */
  aiEnabled = true;
  hard: HardError | null = null;

  private sttBroken = false;
  private ttsBroken = false;
  private ttsFails = 0;
  private pending: ((r: ListenResult) => void) | null = null;
  /**
   * At most one answer typed or tapped while no turn was open, stamped with the
   * line that was playing. It may answer only that line: if any other line is
   * spoken first, it is dropped, because it would answer something not yet heard.
   */
  private waiting: { text: string; turn: number; at: number } | null = null;
  /** The last answer that was dropped for that reason, so the screen can say so. */
  dropped: string | null = null;
  private stopCurrent: (() => void) | null = null;
  private speakTurn = 0;
  private beepCtx: AudioContext | null = null;

  constructor(private hooks: VoiceHooks) {
    onVoicesChanged(() => hooks.onChange());
  }

  /** Ask the server which AI features have keys. A failure just means built-in mode. */
  async init() {
    try {
      const res = await fetch('/api/health', { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        this.features = data.features;
        this.providers = { ...this.providers, ...data.providers };
      }
    } catch { /* static hosting or no server: built-in mode */ }
    this.hooks.onChange();
  }

  sttMode(): 'ai' | 'browser' | 'none' {
    if (this.aiEnabled && this.features.stt && !this.sttBroken && cloudRecordingSupported()) return 'ai';
    return browserRecognitionSupported() ? 'browser' : 'none';
  }
  ttsMode(): 'ai' | 'browser' | 'text' {
    if (this.aiEnabled && this.features.tts && !this.ttsBroken) return 'ai';
    return browserVoiceMode() === 'none' ? 'text' : 'browser';
  }
  understandOn() { return this.aiEnabled && this.features.understand; }
  /** False when lines can only be shown, not spoken: the app then runs in demo mode. */
  voiceOk() { return this.ttsMode() !== 'text'; }

  private setHard(code: HardError | null) { this.hard = code; this.hooks.onHard(code); }
  resetHard() { if (this.hard) this.setHard(null); }

  // ---- speaking -----------------------------------------------------------------
  /** Speak a line one sentence at a time; short pieces start sooner and end more reliably. */
  async speak(text: string, options: { volume?: number } = {}) {
    const turn = ++this.speakTurn;
    // An answer given before this line began cannot be an answer to it.
    if (this.waiting && this.waiting.turn !== turn) this.drop();
    const volume = options.volume ?? 1;
    this.hooks.onPhase('speaking');
    const sentences = (String(text).match(/[^।?!]+[।?!]*/g) || [String(text)]).map((s) => s.trim()).filter(Boolean);
    const alive = () => turn === this.speakTurn;
    const ahead = (i: number) => { if (i < sentences.length && this.ttsMode() === 'ai') speechUrl(sentences[i]).catch(() => { /* handled when played */ }); };
    for (let i = 0; i < sentences.length; i++) {
      if (!alive()) return; // cancelled, or a newer line started
      const s = sentences[i];
      // Fetch the next sentence while this one plays: no pause between them, and
      // never more than two requests at once (free voice plans allow two or three).
      ahead(i + 1);
      const register = (stop: () => void) => { this.stopCurrent = stop; };
      if (this.ttsMode() === 'ai') {
        try { await cloudSpeak(s, volume, register, alive); this.ttsFails = 0; continue; }
        catch {
          // One failed sentence is spoken by the device; only repeated failures end AI speech.
          this.ttsFails += 1;
          if (this.ttsFails >= TTS_FAILS_TO_GIVE_UP) { this.ttsBroken = true; this.hooks.onChange(); }
          if (!alive()) return;
        }
      }
      await browserSpeak(s, volume, register);
    }
    this.stopCurrent = null;
  }

  private beep() {
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      this.beepCtx = this.beepCtx || new Ctx();
      const osc = this.beepCtx.createOscillator(), gain = this.beepCtx.createGain();
      osc.frequency.value = 880;
      gain.gain.value = 0.12;
      osc.connect(gain); gain.connect(this.beepCtx.destination);
      osc.start();
      osc.stop(this.beepCtx.currentTime + 0.12);
    } catch { /* a missing beep must never stop the meeting */ }
  }

  // ---- listening ------------------------------------------------------------------
  listen(context: string): Promise<ListenResult> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (r: ListenResult) => {
        if (settled) return;
        settled = true;
        this.pending = null;
        const stop = this.stopCurrent; this.stopCurrent = null;
        if (stop) stop();
        this.hooks.onListening(null);
        this.hooks.onLevel(0);
        this.hooks.onPhase('thinking');
        resolve(r);
      };
      this.pending = finish;
      this.hooks.onListening(context);

      // An answer typed while the line before this turn was playing belongs to
      // this turn: that line has now been played in full. Anything older was dropped.
      const early = this.takeWaiting();
      if (early !== null) { finish({ ok: true, alternatives: [early], manual: true }); return; }

      (async () => {
        // 400 ms of quiet, a beep, then the microphone opens once the beep is over.
        await wait(400);
        if (settled) return;
        this.beep();
        await wait(180);
        if (settled) return;
        this.hooks.onPhase('listening');
        if (this.hard === 'network' || this.hard === 'unsupported') this.setHard(null);
        if (this.hard) return; // microphone blocked: wait for the touch controls

        const register = (stop: () => void) => { this.stopCurrent = stop; };
        try {
          if (this.sttMode() === 'ai') {
            try {
              finish(await cloudListen(register, (l) => this.hooks.onLevel(l), () => this.hooks.onPhase('thinking')));
              return;
            } catch (e) {
              if (e instanceof Hard) throw e;
              this.sttBroken = true; // the service failed: use the browser for the rest of the meeting
              this.hooks.onChange();
              if (settled) return;
              this.hooks.onPhase('listening');
            }
          }
          finish(await browserListen(register));
        } catch (e) {
          // A hard error keeps the turn open so the touch controls can answer it.
          this.setHard(e instanceof Hard ? e.code : 'unsupported');
        }
      })();
    });
  }

  /**
   * Keypad, quick buttons and the typed test box answer here. If a turn is open
   * the answer goes to it now. Otherwise it waits for the turn right after the
   * line that is playing, and only that turn (see `waiting`). One answer per
   * line: a second tap while one waits is ignored, so a double tap or a quick
   * "bachat sau" + "haan" can never answer a readback nobody has heard.
   */
  submitManual(text: string) {
    if (this.pending) { this.dropped = null; this.pending({ ok: true, alternatives: [text], manual: true }); return; }
    if (this.waiting) { this.dropped = text; this.hooks.onChange(); return; }
    this.waiting = { text, turn: this.speakTurn, at: Date.now() };
    this.dropped = null;
    this.hooks.onChange();
  }

  /** The answer waiting for its turn, if any (for the screen). */
  queued(): string[] {
    return this.waiting ? [this.waiting.text] : [];
  }

  private drop() {
    if (!this.waiting) return;
    this.dropped = this.waiting.text;
    this.waiting = null;
    this.hooks.onChange();
  }

  private takeWaiting(): string | null {
    const w = this.waiting;
    if (!w) return null;
    if (w.turn !== this.speakTurn || Date.now() - w.at > WAIT_TTL_MS) { this.drop(); return null; }
    this.waiting = null;
    this.hooks.onChange();
    return w.text;
  }

  cancel() {
    this.speakTurn += 1; // stops any remaining sentences
    this.waiting = null; // a pause or reset forgets an answer meant for a turn that will not come
    this.dropped = null;
    const stop = this.stopCurrent; this.stopCurrent = null;
    if (stop) stop();
    if (this.pending) this.pending({ ok: false, error: 'aborted' });
  }
}
