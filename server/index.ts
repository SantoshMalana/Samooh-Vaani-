/*
 * Samooh Vaani - server
 * Serves the web app and three optional AI routes. Every AI route answers
 * 503 "key not set" when its key is missing, and the browser then uses its
 * built-in mode, so the app always starts and always works.
 */
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, features } from './config';
import { KeyNotSet, Upstream } from './errors';
import { transcribe } from './stt';
import { synthesize } from './elevenlabs';
import { understand, UnderstandRequest } from './understand';

const app = express();
app.disable('x-powered-by');

// A small per-address limit, so a public link cannot be used to drain the keys.
const hits = new Map<string, { count: number; reset: number }>();
const limit = (max: number): express.RequestHandler => (req, res, next) => {
  const now = Date.now();
  const id = (req.ip || 'unknown') + '|' + req.path;
  const slot = hits.get(id);
  if (!slot || slot.reset < now) { hits.set(id, { count: 1, reset: now + 60000 }); return next(); }
  if (slot.count >= max) { res.status(429).json({ error: 'too many requests' }); return; }
  slot.count += 1;
  next();
};
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, 60000).unref();

const fail = (res: express.Response, e: unknown) => {
  if (e instanceof KeyNotSet) { res.status(503).json({ error: 'key not set', feature: e.feature }); return; }
  if (e instanceof Upstream) { console.error(e.message); res.status(502).json({ error: 'service error', service: e.service, status: e.status }); return; }
  console.error(e);
  res.status(500).json({ error: 'internal error' });
};

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    features: features(),
    providers: {
      stt: config.stt[0] || 'browser',
      tts: config.eleven.keys.size ? 'elevenlabs' : 'browser',
      understand: config.llm.provider ? config.llm.provider + ':' + config.llm.model : 'rules',
    },
  });
});

app.post('/api/stt', limit(60), express.raw({ type: () => true, limit: '6mb' }), async (req, res) => {
  try {
    const audio = req.body as Buffer;
    if (!Buffer.isBuffer(audio) || audio.length < 200) { res.status(400).json({ error: 'no audio' }); return; }
    res.json(await transcribe(audio, String(req.headers['content-type'] || 'audio/webm')));
  } catch (e) { fail(res, e); }
});

app.post('/api/tts', limit(120), express.json({ limit: '20kb' }), async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > 600) { res.status(400).json({ error: 'bad text' }); return; }
    const audio = await synthesize(text);
    res.set('content-type', 'audio/mpeg').set('cache-control', 'private, max-age=3600').send(audio);
  } catch (e) { fail(res, e); }
});

app.post('/api/understand', limit(60), express.json({ limit: '50kb' }), async (req, res) => {
  try {
    const parsed = UnderstandRequest.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'bad request' }); return; }
    res.json({ result: await understand(parsed.data) });
  } catch (e) { fail(res, e); }
});

// The built web app. In development Vite serves it instead.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.join(here, 'web');
app.use(express.static(webDir, { index: 'index.html', maxAge: '1h' }));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(webDir, 'index.html'), (err) => { if (err) next(); });
});
app.use((_req, res) => { res.status(404).json({ error: 'not found' }); });

app.listen(config.port, '0.0.0.0', () => {
  const f = features();
  console.log('Samooh Vaani on http://localhost:' + config.port);
  const sttName = { groq: 'Groq ' + config.groq.sttModel, elevenlabs: 'ElevenLabs ' + config.eleven.sttModel };
  const keys = (n: number) => ' (' + n + (n === 1 ? ' key)' : ' keys, used in turn)');
  console.log('  speech to text : ' + (f.stt ? config.stt.map((p) => sttName[p]).join(', then ') + keys(config.stt[0] === 'groq' ? config.groq.keys.size : config.eleven.keys.size) : 'browser (GROQ_API_KEY / ELEVENLABS_API_KEY not set)'));
  console.log('  text to speech : ' + (f.tts ? 'ElevenLabs ' + config.eleven.ttsModel + keys(config.eleven.keys.size) : 'browser (ELEVENLABS_API_KEY not set)'));
  console.log('  understanding  : ' + (f.understand ? config.llm.provider + ' ' + config.llm.model + keys(config.llm.keys.size) : 'rules only (no language-model key set)'));
});
