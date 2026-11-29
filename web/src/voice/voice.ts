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
import { cloudListen, cloudSpeak, cloudRecordingSupported } from './cloud';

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

export class Voice {
  features: Features = { stt: false, tts: false, understand: false };
  providers: { speech: string; understand: string } = { speech: 'browser', understand: 'rules' };
  /** The user's switch: use AI services when they are available. */
  aiEnabled = true;
  hard: HardError | null = null;

  private sttBroken = false;
  private ttsBroken = false;
  private pending: ((r: ListenResult) => void) | null = null;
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
        this.providers = data.providers;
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
    const volume = options.volume ?? 1;
    this.hooks.onPhase('speaking');
    const sentences = String(text).match(/[^।?!]+[।?!]*/g) || [String(text)];
    for (const sentence of sentences) {
      if (turn !== this.speakTurn) return; // cancelled, or a newer line started
      const s = sentence.trim();
      if (!s) continue;
      const register = (stop: () => void) => { this.stopCurrent = stop; };
      if (this.ttsMode() === 'ai') {
        try { await cloudSpeak(s, volume, register); continue; }
        catch { this.ttsBroken = true; this.hooks.onChange(); if (turn !== this.speakTurn) return; }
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

  /** Keypad, quick buttons and the typed test box answer the current turn here. */
  submitManual(text: string): boolean {
    if (!this.pending) return false;
    this.pending({ ok: true, alternatives: [text], manual: true });
    return true;
  }

  cancel() {
    this.speakTurn += 1; // stops any remaining sentences
    const stop = this.stopCurrent; this.stopCurrent = null;
    if (stop) stop();
    if (this.pending) this.pending({ ok: false, error: 'aborted' });
  }
}
