/*
 * Checks every API key in .env against its real service, then runs one full
 * voice round trip. Run with:  npm run check:keys
 *
 * Keys are printed masked. Nothing is written anywhere.
 *   1. Each Groq key       -> a tiny chat request and a tiny Whisper request
 *   2. Each ElevenLabs key -> a three-letter text-to-speech request
 *   3. Round trip          -> ElevenLabs speaks a Hindi entry, Whisper hears it,
 *                             the rule parser must read savings 100, repayment 500
 *   4. Understanding       -> the language model must turn a free-form sentence
 *                             into the same entry through a tool call
 */
import { config } from '../server/config';
import { mask } from '../server/keys';
import { synthesize } from '../server/elevenlabs';
import { transcribe } from '../server/stt';
import { understand } from '../server/understand';
import { parse, prepareRoster } from '../core/parser';
import { newState } from '../core/engine';

const list = (name: string) => Array.from(new Set((process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean)));
const short = (s: string) => s.replace(/\s+/g, ' ').slice(0, 140);
let bad = 0;
const row = (ok: boolean, label: string, detail: string) => { if (!ok) bad++; console.log('  ' + (ok ? 'OK  ' : 'FAIL') + '  ' + label.padEnd(16) + detail); };

/** One second of silence as a WAV file: enough to prove a key may call Whisper. */
function silentWav(): Buffer {
  const rate = 16000, samples = rate, head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples * 2, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(samples * 2, 40);
  return Buffer.concat([head, Buffer.alloc(samples * 2)]);
}

async function groqChat(key: string): Promise<[boolean, string]> {
  const res = await fetch(config.llm.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: config.llm.model, messages: [{ role: 'user', content: 'Reply with the word ok.' }], max_tokens: 20 }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return [false, res.status + ' ' + short(await res.text())];
  const left = res.headers.get('x-ratelimit-remaining-requests');
  return [true, 'chat ok' + (left ? ' (' + left + ' requests left today)' : '')];
}

async function groqWhisper(key: string): Promise<[boolean, string]> {
  const form = new FormData();
  form.append('model', config.groq.sttModel);
  form.append('language', 'hi');
  form.append('file', new Blob([new Uint8Array(silentWav())], { type: 'audio/wav' }), 'silence.wav');
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST', headers: { authorization: 'Bearer ' + key }, body: form, signal: AbortSignal.timeout(20000),
  });
  return res.ok ? [true, 'whisper ok'] : [false, res.status + ' ' + short(await res.text())];
}

async function elevenTts(key: string): Promise<[boolean, string]> {
  const res = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + config.eleven.voiceId + '?output_format=mp3_44100_128', {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text: 'हाँ', model_id: config.eleven.ttsModel }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return [false, res.status + ' ' + short(await res.text())];
  const bytes = (await res.arrayBuffer()).byteLength;
  let quota = '';
  try {
    const sub = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(10000) });
    if (sub.ok) { const d = (await sub.json()) as any; quota = ' (' + (d.character_limit - d.character_count) + ' of ' + d.character_limit + ' characters left, ' + d.tier + ')'; }
  } catch { /* the quota line is a bonus */ }
  return [true, 'speech ok, ' + bytes + ' bytes' + quota];
}

const attempt = async (fn: () => Promise<[boolean, string]>): Promise<[boolean, string]> => {
  try { return await fn(); } catch (e) { return [false, reason(e)]; }
};

/** "fetch failed" means the request never arrived: a network problem, not a bad key. */
let unreachable = 0;
function reason(e: unknown): string {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  if (err?.message === 'fetch failed' || err?.name === 'TimeoutError') {
    unreachable++;
    return 'could not reach the service (network' + (err.cause?.code ? ': ' + err.cause.code : '') + '). This says nothing about the key.';
  }
  return short(String(err?.message || e));
}

async function main() {
  const llmKeys = list('LLM_API_KEY'), groqKeys = list('GROQ_API_KEY'), elevenKeys = list('ELEVENLABS_API_KEY');
  console.log('\nSamooh Vaani key check');
  console.log('  understanding : ' + (config.llm.provider || 'not set') + ' ' + config.llm.model + ' at ' + config.llm.baseUrl);
  console.log('  hearing       : ' + (config.stt.join(', then ') || 'not set'));
  console.log('  speaking      : ' + (elevenKeys.length ? 'elevenlabs ' + config.eleven.ttsModel : 'not set'));

  console.log('\n1. Language-model keys (' + llmKeys.length + ')');
  for (const k of llmKeys) { const [ok, d] = await attempt(() => groqChat(k)); row(ok, mask(k), d); }

  console.log('\n2. Groq Whisper keys (' + groqKeys.length + ')');
  for (const k of groqKeys) { const [ok, d] = await attempt(() => groqWhisper(k)); row(ok, mask(k), d); }

  console.log('\n3. ElevenLabs keys (' + elevenKeys.length + ')');
  for (const k of elevenKeys) { const [ok, d] = await attempt(() => elevenTts(k)); row(ok, mask(k), d); }

  const state = newState(Date.now());
  const roster = prepareRoster(state.members);

  console.log('\n4. Voice round trip (speak -> hear -> rules)');
  try {
    const said = 'बचत सौ, किस्त पाँच सौ';
    const audio = await synthesize(said);
    const heard = await transcribe(audio, 'audio/mpeg');
    const p = parse(heard.text, roster);
    const ok = p.fields.savings === 100 && p.fields.repayment === 500;
    row(ok, 'round trip', 'said "' + said + '", ' + heard.provider + ' heard "' + heard.text + '", rules read ' + JSON.stringify(p.fields));
  } catch (e) { row(false, 'round trip', reason(e)); }

  console.log('\n5. Understanding a free-form sentence (tool call)');
  const cases: [string, string, (r: any) => boolean][] = [
    ['Sunita ne aaj sau rupaye jama kiye aur paanch sau chukaye', 'entry', (r) => r?.intent === 'entry' && r.fields.savings === 100 && r.fields.repayment === 500],
    ['आज मेरे पास देने को कुछ है नहीं दीदी', 'entry', (r) => r?.intent === 'nothing'],
    ['वो तो आज मायके गई है', 'entry', (r) => r?.intent === 'absent'],
    ['bilkul theek bola aapne', 'confirm', (r) => r?.intent === 'yes'],
  ];
  for (const [text, context, good] of cases) {
    try {
      const started = Date.now();
      const r = await understand({
        text, context,
        members: state.members.map((m) => ({ id: m.id, name: m.name, nameHindi: m.nameHindi })),
        current: { memberId: 'sunita', loanDue: 5000, draft: context === 'confirm' ? { savings: 100, repayment: 500 } : null },
      });
      row(good(r), context, '"' + text + '" -> ' + (r ? r.intent + ' ' + JSON.stringify(r.fields) : 'not understood') + ' in ' + (Date.now() - started) + ' ms');
    } catch (e) { row(false, context, reason(e)); }
  }

  const verdict = !bad ? 'All checks passed.'
    : unreachable === bad ? 'Nothing could be reached. Check the internet connection, VPN or firewall and run this again.'
    : bad + ' check(s) failed. Remove dead keys from .env; the app skips them but each one costs a retry.';
  console.log('\n' + verdict + '\n');
  process.exit(bad ? 1 : 0);
}

main();
