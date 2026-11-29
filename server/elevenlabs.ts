/*
 * ElevenLabs: speech to text (Scribe) and text to speech.
 * Both are optional. Without ELEVENLABS_API_KEY the routes answer
 * "key not set" and the browser's own speech is used.
 */
import { createHash } from 'node:crypto';
import { config } from './config';
import { KeyNotSet, Upstream } from './errors';

const API = 'https://api.elevenlabs.io/v1';

const EXTENSION: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };

/** Turn a short recording of Hindi speech into text. */
export async function transcribe(audio: Buffer, mime: string): Promise<string> {
  if (!config.eleven.key) throw new KeyNotSet('stt');
  const type = mime.split(';')[0].trim() || 'audio/webm';
  const form = new FormData();
  form.append('model_id', config.eleven.sttModel);
  form.append('language_code', 'hi');
  form.append('tag_audio_events', 'false');
  form.append('file', new Blob([new Uint8Array(audio)], { type }), 'speech.' + (EXTENSION[type] || 'webm'));
  const res = await fetch(API + '/speech-to-text', {
    method: 'POST',
    headers: { 'xi-api-key': config.eleven.key },
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Upstream('speech-to-text', res.status, await res.text());
  const data = (await res.json()) as { text?: string };
  return String(data.text || '').trim();
}

// The app speaks a small set of lines again and again, so identical lines are
// served from memory: faster for the meeting and cheaper for the key's owner.
const cache = new Map<string, Buffer>();
const CACHE_LIMIT = 300;

/** Turn one Hindi line into MP3 audio. */
export async function synthesize(text: string): Promise<Buffer> {
  if (!config.eleven.key) throw new KeyNotSet('tts');
  const id = createHash('sha1').update(config.eleven.voiceId + '|' + config.eleven.ttsModel + '|' + text).digest('hex');
  const hit = cache.get(id);
  if (hit) return hit;
  const res = await fetch(API + '/text-to-speech/' + encodeURIComponent(config.eleven.voiceId) + '?output_format=mp3_44100_128', {
    method: 'POST',
    headers: { 'xi-api-key': config.eleven.key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: config.eleven.ttsModel }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Upstream('text-to-speech', res.status, await res.text());
  const audio = Buffer.from(await res.arrayBuffer());
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(id, audio);
  return audio;
}
