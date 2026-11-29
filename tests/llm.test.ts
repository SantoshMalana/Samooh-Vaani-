// @ts-nocheck
// Run with: npx tsx tests/llm.test.ts
// The whole understanding path against a stand-in language-model server on this
// machine: request shape, key rotation on a throttled key, and checked results.
// Needs no real key and no internet.
import assert from 'node:assert';
import http from 'node:http';

const seen = [];
let reply = { name: 'record_amounts', arguments: JSON.stringify({ savings: 100, repayment: 500 }) };

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const key = String(req.headers.authorization || '').replace('Bearer ', '');
    seen.push({ key, url: req.url, body: JSON.parse(body) });
    if (key === 'key-one') { res.writeHead(429, { 'content-type': 'application/json' }); res.end('{"error":"rate limit"}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: reply }] } }] }));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

// Set before the server code is loaded; values already set are not replaced by a .env file.
Object.assign(process.env, {
  LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'key-one, key-two,key-three', ANTHROPIC_API_KEY: '',
  LLM_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/v1/', LLM_MODEL: 'test-model', LLM_REASONING_EFFORT: 'low',
});
const { understand } = await import('../server/understand');
const { config } = await import('../server/config');

const members = [{ id: 'sunita', name: 'Sunita', nameHindi: 'सुनीता' }, { id: 'rekha', name: 'Rekha', nameHindi: 'रेखा' }];
const ask = (text, context = 'entry') => understand({ text, context, members, current: { memberId: 'sunita', loanDue: 5000, draft: null } });
let n = 0;
const check = async (name, fn) => { await fn(); n++; };

await check('several keys are read from one variable', async () => {
  assert.strictEqual(config.llm.provider, 'openai-compatible');
  assert.strictEqual(config.llm.keys.size, 3);
});

await check('a throttled key is skipped and the sentence is still understood', async () => {
  const r = await ask('Sunita ne sau rupaye jama kiye aur paanch sau chukaye');
  assert.strictEqual(r.intent, 'entry');
  assert.deepStrictEqual(r.fields, { savings: 100, repayment: 500 });
  assert.strictEqual(r.source, 'ai');
  assert.deepStrictEqual(seen.map((s) => s.key), ['key-one', 'key-two']);
});

await check('the request asks for exactly one tool call', async () => {
  const { url, body } = seen[1];
  assert.strictEqual(url, '/v1/chat/completions');
  assert.strictEqual(body.model, 'test-model');
  assert.strictEqual(body.tool_choice, 'required');
  assert.strictEqual(body.reasoning_effort, 'low');
  assert.strictEqual(body.tools.length, 11);
  assert.ok(body.tools.every((t) => t.type === 'function' && t.function.name && t.function.parameters));
  assert.ok(body.messages[0].content.includes('Never invent an amount'));
  assert.ok(body.messages[0].content.includes('sunita'));
});

await check('the resting key is not tried again straight away', async () => {
  await ask('haan', 'confirm');
  await ask('haan', 'confirm');
  assert.deepStrictEqual(seen.slice(2).map((s) => s.key), ['key-three', 'key-two']);
});

await check('an amount over the limit is refused, whatever the model says', async () => {
  reply = { name: 'record_amounts', arguments: JSON.stringify({ savings: 100, repayment: 999999 }) };
  assert.strictEqual(await ask('kuch bhi'), null);
});

await check('a broken or unknown tool call is refused', async () => {
  reply = { name: 'record_amounts', arguments: '{not json' };
  assert.strictEqual(await ask('kuch bhi'), null);
  reply = { name: 'delete_everything', arguments: '{}' };
  assert.strictEqual(await ask('kuch bhi'), null);
});

server.close();
console.log('language-model path: ' + n + ' checks passed');
