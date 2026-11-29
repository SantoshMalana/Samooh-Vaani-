/*
 * Speech to text.
 * Groq's hosted Whisper is the first choice, ElevenLabs Scribe the second.
 * If the first service fails, the same clip is tried on the other, and if
 * neither is configured the browser's own recogniser is used instead.
 * Every transcript is cleaned (see transcript.ts): words the recogniser
 * invented from noise come back as an empty transcript, so the app asks again.
 */
import { config } from './config';
import { KeyNotSet, Upstream } from './errors';
import { transcribeWithElevenLabs, audioFileName } from './elevenlabs';
import { VOCABULARY, fromWhisper, clean } from './transcript';

/** Turn a short recording of Hindi speech into text with Whisper on Groq. */
export function transcribeWithGroq(audio: Buffer, mime: string): Promise<string> {
  const type = mime.split(';')[0].trim() || 'audio/webm';
  return config.groq.keys.use(async (key) => {
    const form = new FormData();
    form.append('model', config.groq.sttModel);
    form.append('language', 'hi');
    // verbose_json adds, per segment, how likely Whisper thinks it was not speech at all.
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    form.append('prompt', VOCABULARY);
    form.append('file', new Blob([new Uint8Array(audio)], { type }), audioFileName(type));
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key },
      body: form,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Upstream('groq speech-to-text', res.status, await res.text());
    return fromWhisper((await res.json()) as Parameters<typeof fromWhisper>[0]);
  });
}

export async function transcribe(audio: Buffer, mime: string): Promise<{ text: string; provider: string }> {
  if (!config.stt.length) throw new KeyNotSet('stt');
  let last: unknown;
  for (const provider of config.stt) {
    try {
      const raw = provider === 'groq' ? await transcribeWithGroq(audio, mime) : await transcribeWithElevenLabs(audio, mime);
      return { text: clean(raw), provider };
    } catch (e) {
      last = e;
      if (e instanceof Upstream) console.error(e.message);
    }
  }
  throw last;
}
