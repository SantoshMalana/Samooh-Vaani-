/*
 * AI speech through the server: ElevenLabs speech-to-text and text-to-speech.
 * The browser records one utterance, decides by itself when the speaker has
 * stopped (a simple energy-based voice detector), and sends only that clip.
 * Nothing is stored: the clip lives in memory until the transcript comes back.
 */
import type { ListenResult } from '../../../core/types';
import { Hard } from './browser';
import { createDetector, VAD } from './vad';

let stream: MediaStream | null = null;
let audioCtx: AudioContext | null = null;

async function microphone(): Promise<MediaStream> {
  if (stream && stream.getAudioTracks().some((t) => t.readyState === 'live')) return stream;
  if (!navigator.mediaDevices?.getUserMedia) throw new Hard('unsupported');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    return stream;
  } catch (e: any) {
    if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') throw new Hard('not-allowed');
    if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') throw new Hard('no-microphone');
    throw new Hard('no-microphone');
  }
}

export function releaseMicrophone() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

const pickMime = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => {
  try { return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m); } catch { return false; }
}) || '';

export const cloudRecordingSupported = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;


/** Record until the speaker stops. Resolves null when nobody spoke. */
async function recordUtterance(register: (stop: () => void) => void, onLevel?: (level: number) => void): Promise<Blob | null> {
  const mic = await microphone();
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  audioCtx = audioCtx || new Ctx();
  if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
  const source = audioCtx.createMediaStreamSource(mic);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);

  const mime = pickMime();
  const recorder = mime ? new MediaRecorder(mic, { mimeType: mime }) : new MediaRecorder(mic);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  return new Promise((resolve) => {
    const startedAt = performance.now();
    const detector = createDetector();
    let aborted = false;
    const stop = (keep: boolean) => {
      clearInterval(tick);
      recorder.onstop = () => {
        try { source.disconnect(); } catch { /* already disconnected */ }
        onLevel?.(0);
        resolve(keep && chunks.length ? new Blob(chunks, { type: recorder.mimeType || mime || 'audio/webm' }) : null);
      };
      try { recorder.stop(); } catch { recorder.onstop?.(new Event('stop')); }
    };
    register(() => { aborted = true; stop(false); });
    const tick = setInterval(() => {
      if (aborted) return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const rms = Math.sqrt(sum / samples.length);
      onLevel?.(Math.min(1, rms * 8));
      const decision = detector.push(rms, performance.now() - startedAt);
      if (decision !== 'listen') stop(decision === 'keep');
    }, VAD.frameMs);
    recorder.start();
  });
}

/** Listen for one utterance and transcribe it on the server. Throws when the cloud path is unusable. */
export async function cloudListen(register: (stop: () => void) => void, onLevel?: (level: number) => void, onThinking?: () => void): Promise<ListenResult> {
  let aborted = false;
  let stopRecording = () => {};
  register(() => { aborted = true; stopRecording(); });
  const clip = await recordUtterance((s) => { stopRecording = s; }, onLevel);
  if (aborted) return { ok: false, error: 'aborted' };
  if (!clip) return { ok: false, error: 'no-speech' };
  onThinking?.();
  const res = await fetch('/api/stt', { method: 'POST', headers: { 'content-type': clip.type || 'audio/webm' }, body: clip, signal: AbortSignal.timeout(25000) });
  if (aborted) return { ok: false, error: 'aborted' };
  if (!res.ok) throw new Error('stt ' + res.status);
  const text = String((await res.json()).text || '').trim();
  return text ? { ok: true, alternatives: [text] } : { ok: false, error: 'no-speech' };
}

// Spoken lines repeat a lot ("Darj ho gaya"), so audio is kept for the session.
// The map holds promises, so a sentence that is already being fetched is not
// fetched twice, and a failed fetch is forgotten so the next try starts fresh.
const clips = new Map<string, Promise<string>>();

/**
 * Start fetching the audio for one sentence and return its URL when ready.
 * A readback is several sentences; fetching them all at once removes the
 * pause between sentences that a fetch-then-play loop leaves.
 */
export function speechUrl(text: string): Promise<string> {
  let url = clips.get(text);
  if (!url) {
    url = (async () => {
      const res = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(25000) });
      if (!res.ok) throw new Error('tts ' + res.status);
      return URL.createObjectURL(await res.blob());
    })();
    clips.set(text, url);
    url.catch(() => { if (clips.get(text) === url) clips.delete(text); });
  }
  return url;
}

/** Speak one line with the cloud voice. Throws when the cloud path is unusable. */
export async function cloudSpeak(text: string, volume: number, register: (stop: () => void) => void, alive: () => boolean = () => true): Promise<void> {
  const url = await speechUrl(text);
  if (!alive()) return; // stopped while the audio was on its way
  await new Promise<void>((resolve, reject) => {
    const audio = new Audio(url);
    audio.volume = volume;
    let done = false;
    const finish = () => { if (done) return; done = true; resolve(); };
    audio.onended = finish;
    audio.onerror = () => { if (!done) { done = true; reject(new Error('audio playback failed')); } };
    register(() => { try { audio.pause(); } catch { /* not playing */ } finish(); });
    audio.play().catch((e) => { if (!done) { done = true; reject(e); } });
  });
}
