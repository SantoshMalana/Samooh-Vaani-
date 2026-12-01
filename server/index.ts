/*
 * Samooh Vaani - server as one Node process (npm start, Docker).
 * Serves the API routes (server/app.ts) and the built web app.
 */
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, features } from './config';
import { createApi, notFound } from './app';

const app = createApi();

// The built web app. In development Vite serves it instead.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.join(here, 'web');
app.use(express.static(webDir, { index: 'index.html', maxAge: '1h' }));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(webDir, 'index.html'), (err) => { if (err) next(); });
});
app.use(notFound);

app.listen(config.port, '0.0.0.0', () => {
  const f = features();
  console.log('Samooh Vaani on http://localhost:' + config.port);
  const sttName = { groq: 'Groq ' + config.groq.sttModel, elevenlabs: 'ElevenLabs ' + config.eleven.sttModel };
  const keys = (n: number) => ' (' + n + (n === 1 ? ' key)' : ' keys, used in turn)');
  console.log('  speech to text : ' + (f.stt ? config.stt.map((p) => sttName[p]).join(', then ') + keys(config.stt[0] === 'groq' ? config.groq.keys.size : config.eleven.keys.size) : 'browser (GROQ_API_KEY / ELEVENLABS_API_KEY not set)'));
  console.log('  text to speech : ' + (f.tts ? 'ElevenLabs ' + config.eleven.ttsModel + keys(config.eleven.keys.size) : 'browser (ELEVENLABS_API_KEY not set)'));
  console.log('  understanding  : ' + (f.understand ? config.llm.provider + ' ' + config.llm.model + keys(config.llm.keys.size) : 'rules only (no language-model key set)'));
});
