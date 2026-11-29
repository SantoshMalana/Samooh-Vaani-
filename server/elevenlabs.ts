/*
 * ElevenLabs: text to speech, and speech to text (Scribe) as a second choice.
 * Optional. Without ELEVENLABS_API_KEY the routes answer "key not set" and the
 * browser's own speech is used.
 */
import { createHash } from 'node:crypto';
import { config } from './config';
import { Upstream } from './errors';

const API = 'https://api.elevenlabs.io/v1';

const EXTENSION: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };
export const audioFileName = (mime: string) => 'speech.' + (EXTENSION[mime.split(';')[0].trim()] || 'webm');

/** Turn a short recording of Hindi speech into text with Scribe. */
export function transcribeWithElevenLabs(audio: Buffer, mime: string): Promise<string> {
  const type = mime.split(';')[0].trim() || 'audio/webm';
  return config.eleven.keys.use(async (key) => {
    const form = new FormData();
    form.append('model_id', config.eleven.sttModel);
    form.append('language_code', 'hi');
    form.append('tag_audio_events', 'false');
    form.append('file', new Blob([new Uint8Array(audio)], { type }), audioFileName(type));
    const res = await fetch(API + '/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': key },
      body: form,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Upstream('elevenlabs speech-to-text', res.status, await res.text());
    const data = (await res.json()) as { text?: string };
    return String(data.text || '').trim();
  });
}

// The app speaks a small set of lines again and again, so identical lines are
// served from memory: faster for the meeting and cheaper for the key's owner.
const cache = new Map<string, Buffer>();
const CACHE_LIMIT = 300;

/** Turn one Hindi line into MP3 audio. */
export async function synthesize(text: string): Promise<Buffer> {
  const id = createHash('sha1').update(config.eleven.voiceId + '|' + config.eleven.ttsModel + '|' + text).digest('hex');
  const hit = cache.get(id);
  if (hit) return hit;
  const audio = await config.eleven.keys.use(async (key) => {
    const res = await fetch(API + '/text-to-speech/' + encodeURIComponent(config.eleven.voiceId) + '?output_format=mp3_44100_128', {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: config.eleven.ttsModel }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Upstream('elevenlabs text-to-speech', res.status, await res.text());
    return Buffer.from(await res.arrayBuffer());
  });
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(id, audio);
  return audio;
}
