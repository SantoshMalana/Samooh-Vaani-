/*
 * All configuration comes from environment variables, and every one of them is
 * optional. With none set the server still starts and the app works in its
 * built-in mode (browser speech and the rule parser).
 */
try { process.loadEnvFile?.('.env'); } catch { /* no .env file: that is fine */ }

const env = (name: string, fallback = '') => (process.env[name] || fallback).trim();

type LlmProvider = 'anthropic' | 'openai-compatible' | null;

function llm() {
  const anthropicKey = env('ANTHROPIC_API_KEY');
  const openKey = env('LLM_API_KEY') || env('OPENAI_API_KEY');
  const wanted = env('LLM_PROVIDER').toLowerCase();
  let provider: LlmProvider = null;
  if (wanted === 'anthropic' && anthropicKey) provider = 'anthropic';
  else if (wanted && wanted !== 'anthropic' && openKey) provider = 'openai-compatible';
  else if (anthropicKey) provider = 'anthropic';
  else if (openKey) provider = 'openai-compatible';
  return {
    provider,
    key: provider === 'anthropic' ? anthropicKey : openKey,
    baseUrl: env('LLM_BASE_URL', 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: env('LLM_MODEL', provider === 'anthropic' ? 'claude-haiku-5-5' : 'gpt-4o-mini'),
  };
}

export const config = {
  port: Number(env('PORT', '3000')),
  eleven: {
    key: env('ELEVENLABS_API_KEY'),
    sttModel: env('ELEVENLABS_STT_MODEL', 'scribe_v2'),
    ttsModel: env('ELEVENLABS_TTS_MODEL', 'eleven_multilingual_v2'),
    voiceId: env('ELEVENLABS_VOICE_ID', '21m00Tcm4TlvDq8ikWAM'),
  },
  llm: llm(),
};

export const features = () => ({
  stt: !!config.eleven.key,
  tts: !!config.eleven.key,
  understand: !!config.llm.provider,
});
