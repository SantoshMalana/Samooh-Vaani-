/*
 * All configuration comes from environment variables, and every one of them is
 * optional. With none set the server still starts and the app works in its
 * built-in mode (browser speech and the rule parser).
 *
 * Any key variable may hold several keys separated by commas. They are used in
 * turn, and a key that is rejected or rate-limited is skipped (see keys.ts).
 */
import { KeyRing } from './keys';

try { process.loadEnvFile?.('.env'); } catch { /* no .env file: that is fine */ }

const env = (name: string, fallback = '') => (process.env[name] || fallback).trim();
const list = (name: string) => env(name).split(',').map((s) => s.trim()).filter(Boolean);

type LlmProvider = 'anthropic' | 'openai-compatible' | null;

function llm() {
  const anthropicKeys = list('ANTHROPIC_API_KEY');
  const openKeys = list('LLM_API_KEY').length ? list('LLM_API_KEY') : list('OPENAI_API_KEY');
  const wanted = env('LLM_PROVIDER').toLowerCase();
  let provider: LlmProvider = null;
  if (wanted === 'anthropic' && anthropicKeys.length) provider = 'anthropic';
  else if (wanted && wanted !== 'anthropic' && openKeys.length) provider = 'openai-compatible';
  else if (anthropicKeys.length) provider = 'anthropic';
  else if (openKeys.length) provider = 'openai-compatible';
  return {
    provider,
    keys: new KeyRing('understand', provider === 'anthropic' ? anthropicKeys : provider ? openKeys : []),
    baseUrl: env('LLM_BASE_URL', 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: env('LLM_MODEL', provider === 'anthropic' ? 'claude-haiku-5-5' : 'gpt-4o-mini'),
    // Only for reasoning models on OpenAI-compatible services (for example "low" for gpt-oss on Groq).
    reasoningEffort: env('LLM_REASONING_EFFORT'),
  };
}

const groqKeys = list('GROQ_API_KEY');
const elevenKeys = list('ELEVENLABS_API_KEY');

/** Which service transcribes speech. Groq Whisper is preferred when both are set. */
function sttOrder(): ('groq' | 'elevenlabs')[] {
  const have = { groq: groqKeys.length > 0, elevenlabs: elevenKeys.length > 0 };
  const wanted = env('STT_PROVIDER').toLowerCase();
  const order: ('groq' | 'elevenlabs')[] = wanted === 'elevenlabs' ? ['elevenlabs', 'groq'] : ['groq', 'elevenlabs'];
  return order.filter((p) => have[p]);
}

export const config = {
  port: Number(env('PORT', '3000')),
  groq: {
    keys: new KeyRing('stt', groqKeys),
    sttModel: env('GROQ_STT_MODEL', 'whisper-large-v3'),
  },
  eleven: {
    keys: new KeyRing('tts', elevenKeys),
    sttModel: env('ELEVENLABS_STT_MODEL', 'scribe_v2'),
    ttsModel: env('ELEVENLABS_TTS_MODEL', 'eleven_multilingual_v2'),
    // Matilda, a premade voice: free accounts may use premade voices through the
    // API, but not library voices. Of seven premade voices tried, Whisper heard
    // her Hindi best.
    voiceId: env('ELEVENLABS_VOICE_ID', 'XrExE9yKIg1WjnnlVkGX'),
  },
  stt: sttOrder(),
  llm: llm(),
};

export const features = () => ({
  stt: config.stt.length > 0,
  tts: config.eleven.keys.size > 0,
  understand: !!config.llm.provider,
});
