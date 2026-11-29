/*
 * Built-in browser speech: the keyless mode.
 * Recognition uses Chrome's SpeechRecognition (hi-IN); output uses
 * speechSynthesis with a Hindi voice when the device has one.
 */
import type { ListenResult } from '../../../core/types';

const w = window as any;
const SR: any = w.SpeechRecognition || w.webkitSpeechRecognition;
const synth: SpeechSynthesis | undefined = window.speechSynthesis;

export type HardError = 'network' | 'not-allowed' | 'no-microphone' | 'unsupported';

/** Thrown when the microphone or recogniser cannot be used at all. */
export class Hard extends Error {
  constructor(public code: HardError) { super(code); }
}

export const browserRecognitionSupported = () => !!SR;

/** Listen for one utterance. Rejects with Hard when voice cannot work; `stop` aborts it. */
export function browserListen(register: (stop: () => void) => void): Promise<ListenResult> {
  return new Promise((resolve, reject) => {
    if (!SR) { reject(new Hard('unsupported')); return; }
    if (navigator.onLine === false) { reject(new Hard('network')); return; }
    let rec: any, done = false, hard: HardError | null = null;
    const finish = (r: ListenResult) => { if (done) return; done = true; clearTimeout(guard); resolve(r); };
    try { rec = new SR(); } catch { reject(new Hard('unsupported')); return; }
    rec.lang = 'hi-IN';
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    rec.onresult = (e: any) => {
      const res = e.results[e.results.length - 1];
      const alternatives: string[] = [];
      for (let i = 0; i < res.length; i++) {
        const t = String(res[i].transcript || '').trim();
        if (t) alternatives.push(t);
      }
      finish(alternatives.length ? { ok: true, alternatives } : { ok: false, error: 'no-speech' });
    };
    rec.onerror = (e: any) => {
      if (e.error === 'network') hard = 'network';
      else if (e.error === 'not-allowed' || e.error === 'service-not-allowed') hard = 'not-allowed';
      else if (e.error === 'audio-capture') hard = 'no-microphone';
      else if (e.error !== 'aborted') finish({ ok: false, error: 'no-speech' });
    };
    rec.onend = () => {
      if (done) return;
      if (hard) { done = true; clearTimeout(guard); reject(new Hard(hard)); }
      else finish({ ok: false, error: 'no-speech' });
    };
    const guard = setTimeout(() => { try { rec.stop(); } catch { /* already stopped */ } }, 9000);
    register(() => { try { rec.onresult = rec.onerror = rec.onend = null; rec.abort(); } catch { /* gone */ } finish({ ok: false, error: 'aborted' }); });
    try { rec.start(); } catch { finish({ ok: false, error: 'no-speech' }); }
  });
}

// ---- voice output -----------------------------------------------------------
let voices: SpeechSynthesisVoice[] = [];
let hindi: SpeechSynthesisVoice | null = null;
const listeners: (() => void)[] = [];

function loadVoices() {
  if (!synth) return;
  voices = synth.getVoices() || [];
  hindi = voices.find((v) => /^hi([-_]|$)/i.test(v.lang)) || null;
  listeners.forEach((fn) => fn());
}
if (synth) { loadVoices(); synth.onvoiceschanged = loadVoices; }
export const onVoicesChanged = (fn: () => void) => { listeners.push(fn); };

/**
 * voice   - a Hindi voice is installed
 * unknown - the browser lists no voices yet (common on Android, where hi-IN still speaks)
 * none    - voices exist but none is Hindi, or there is no synthesis at all
 */
export function browserVoiceMode(): 'voice' | 'unknown' | 'none' {
  if (!synth) return 'none';
  if (hindi) return 'voice';
  return voices.length ? 'none' : 'unknown';
}

/** Speak one sentence. Resolves when it has finished, by event, by polling or by a backstop timer. */
export function browserSpeak(text: string, volume: number, register: (stop: () => void) => void): Promise<void> {
  return new Promise((resolve) => {
    let done = false, started = false, poll: any = null, timer: any = null;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); clearInterval(poll); resolve(); };
    register(() => { try { synth?.cancel(); } catch { /* nothing speaking */ } finish(); });
    if (!synth || browserVoiceMode() === 'none') {
      // No Hindi voice: leave the line on screen long enough to read.
      timer = setTimeout(finish, Math.max(1200, text.length * 60));
      return;
    }
    timer = setTimeout(finish, Math.min(20000, 2500 + text.length * 160));
    try {
      if (synth.speaking || synth.pending) synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'hi-IN';
      if (hindi) u.voice = hindi;
      u.rate = 0.9;
      u.volume = volume;
      u.onstart = () => { started = true; };
      u.onend = finish;
      u.onerror = finish;
      (window as any).__svUtterance = u; // keep a reference so it is not collected mid-speech
      synth.speak(u);
      // Some Android builds never fire the end event, so watch the engine too.
      poll = setInterval(() => {
        if (synth.speaking) started = true;
        else if (started && !synth.pending) finish();
      }, 200);
    } catch { finish(); }
  });
}
