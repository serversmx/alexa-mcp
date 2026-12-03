import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { EventEmitter } from 'node:events';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT, errors } from 'jose';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadOAuthConfig, createTokenVerifier, createOAuthHandler, downloadJwks } from '../src/oauth.js';
import { createStaticHandler } from '../src/http-app.js';
import { createServer, toolNames } from '../src/server.js';
import { AlexaClient } from '../src/alexa-client.js';

const env = {
  OAUTH_ISSUER: 'https://auth.example.com/oidc', OAUTH_JWKS_URL: 'https://auth.example.com/oidc/jwks',
  OAUTH_RESOURCE: 'https://mcp.example.com/mcp', OAUTH_SCOPE: 'alexa:read',
  OAUTH_ALLOWED_SUBJECTS: 'user', OAUTH_ALLOWED_CLIENT_IDS: 'client',
  OAUTH_ALLOWED_TOOLS: 'alexa_list_devices', OAUTH_PORT: '3001',
};
const config = loadOAuthConfig(env);
const { privateKey, publicKey } = await generateKeyPair('ES384');
const jwk = { ...await exportJWK(publicKey), kid: 'test', alg: 'ES384' };
const keySet = createLocalJWKSet({ keys: [jwk] });
const verify = createTokenVerifier(config, keySet);
const claims = { iss: config.issuer, aud: config.resource, sub: 'user', client_id: 'client', scope: config.scope };
const sign = (changes = {}, alg = 'ES384') => new SignJWT({ ...claims, exp: Math.floor(Date.now() / 1000) + 120, ...changes })
  .setProtectedHeader({ typ: 'at+jwt', alg, kid: 'test' }).sign(privateKey);
const token = await sign();

// Lightweight requests for unit checks; socket integration tests follow below.
async function request(handler, { path = '/mcp', method = 'POST', headers = {}, rawHeaders, body = '{}' } = {}) {
  const req = Object.assign(Readable.from([Buffer.from(body)]), { url: path, method, headers, rawHeaders: rawHeaders ?? Object.entries(headers).flat() });
  const chunks = [];
  const res = new Writable({ write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); } });
  const completed = new Promise((resolve, reject) => { res.once('finish', resolve); res.once('error', reject); });
  res.headers = {};
  res.setHeader = (key, value) => { res.headers[key.toLowerCase()] = value; };
  res.writeHead = (status, values) => { res.status = status; for (const [key, value] of Object.entries(values)) res.setHeader(key, value); res.headersSent = true; };
  await handler(req, res);
  await completed;
  res.body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
  assert.equal(res.headers['cache-control'], 'no-store');
  return res;
}
const authorized = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
const makeHandler = (keys = keySet) => createOAuthHandler(config, { keySet: keys, handleMcp: async (_req, res, options) => {
  assert.deepEqual(options.audit, { sub: 'user', clientId: 'client' });
  assert.deepEqual(options.allowedTools, config.allowedTools);
  res.writeHead(200, {}); res.end(JSON.stringify({ ok: true }));
} });

test('OAuth config is optional and rejects invalid settings', () => {
  assert.equal(loadOAuthConfig({}), null);
  for (const name of Object.keys(env)) {
    const missing = { ...env }; delete missing[name];
    assert.throws(() => loadOAuthConfig(missing), new RegExp(name));
  }
  for (const name of ['OAUTH_ALLOWED_SUBJECTS', 'OAUTH_ALLOWED_CLIENT_IDS', 'OAUTH_ALLOWED_TOOLS']) {
    for (const value of ['*', 'user,*', ',', 'user,']) assert.throws(() => loadOAuthConfig({ ...env, [name]: value }), new RegExp(name));
  }
  const invalid = {
    OAUTH_PORT: ['3000', '0', '65536', '1.5', '3e3'],
    OAUTH_JWKS_URL: ['https://other.example.com/jwks', 'http://auth.example.com/jwks'],
    OAUTH_ALLOWED_TOOLS: ['unknown_tool'], OAUTH_SCOPE: ['two scopes', 'a"b', 'a\\b'],
    OAUTH_RESOURCE: ['https://mcp.example.com/other', 'https://mcp.example.com/mcp?', 'https://x:y@mcp.example.com/mcp'],
    OAUTH_ISSUER: ['http://auth.example.com', 'https://auth.example.com/#x', 'not a url'],
    OAUTH_JWT_ALGORITHMS: ['none', 'HS256', 'ES384,', ''],
  };
  for (const [name, values] of Object.entries(invalid)) for (const value of values) {
    assert.throws(() => loadOAuthConfig({ ...env, [name]: value }), new RegExp(name));
  }
  assert.deepEqual(config.algorithms, ['ES384']);
  assert.deepEqual(loadOAuthConfig({ ...env, OAUTH_JWT_ALGORITHMS: 'ES256, RS256' }).algorithms, ['ES256', 'RS256']);
});

for (const name of ['OAUTH_ALLOWED_SUBJECTS', 'OAUTH_ALLOWED_CLIENT_IDS', 'OAUTH_RESOURCE']) {
  test(`guard config ${name} missing or empty`, () => {
    for (const value of [undefined, '', '   ']) {
      const input = { ...env, [name]: value };
      if (value === undefined) delete input[name];
      assert.throws(() => loadOAuthConfig(input), new RegExp(name));
    }
  });
}

test('guard partial OAuth config cannot disable authorization', () => {
  for (const name of ['OAUTH_PORT', 'OAUTH_UNKNOWN_SETTING']) {
    assert.throws(() => loadOAuthConfig({ [name]: '' }), /OAUTH_RESOURCE/);
  }
});

test('guard subject rejects another signed subject', async () => {
  assert.equal((await verify(await sign({ sub: 'other' }))).status, 403);
});

test('guard audience rejects casa token at negocio with same issuer and key', async () => {
  const negocio = loadOAuthConfig({ ...env, OAUTH_RESOURCE: 'https://negocio.example.com/mcp' });
  const casaToken = await sign({ aud: 'https://casa.example.com/mcp' });
  assert.equal((await createTokenVerifier(negocio, keySet)(casaToken)).status, 401);
});

test('guard client rejects signed client outside allowlist', async () => {
  assert.equal((await verify(await sign({ client_id: 'other' }))).status, 403);
});

test('guard scope rejects signed token without scope', async () => {
  assert.equal((await verify(await sign({ scope: undefined }))).status, 403);
});

test('JWT authorization and claim validation', async () => {
  assert.deepEqual(await verify(token), { ok: true, sub: 'user', clientId: 'client' });
  assert.equal((await verify(await sign({ client_id: undefined, azp: 'client' }))).ok, true);
  assert.equal((await verify(await sign({ azp: 'client' }))).ok, true);
  for (const changes of [
    { aud: 'https://other.example.com/mcp' }, { iss: 'https://other.example.com/oidc' },
    { exp: Math.floor(Date.now() / 1000) - 60 }, { exp: undefined }, { sub: undefined },
    { client_id: 'client', azp: 'other' }, { client_id: undefined }, { client_id: 123 },
  ]) assert.equal((await verify(await sign(changes))).status, 401);
  for (const changes of [{ sub: 'other' }, { client_id: 'other' }]) assert.equal((await verify(await sign(changes))).status, 403);
  for (const scope of [undefined, 'other', ['alexa:read']]) assert.deepEqual(await verify(await sign({ scope })), { ok: false, status: 403, error: 'insufficient_scope', sub: 'user', client: 'client' });
  assert.equal((await verify('x'.repeat(8193))).status, 401);
  assert.equal((await verify('a'.repeat(64))).status, 401);
  const parts = token.split('.'); parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
  assert.equal((await verify(parts.join('.'))).status, 401);
});

test('OAuth HTTP responses, metadata, challenges and isolation', async () => {
  const handler = makeHandler();
  assert.equal((await request(handler, { headers: authorized })).status, 200);
  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    const res = await request(handler, { path, method: 'GET', headers: { host: 'evil.example', 'x-forwarded-host': 'evil.example' } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { resource: config.resource, authorization_servers: [config.issuer], scopes_supported: [config.scope], bearer_methods_supported: ['header'], resource_name: 'Alexa MCP' });
  }
  for (const method of ['GET', 'HEAD']) assert.equal((await request(handler, { path: '/healthz', method })).status, 200);
  assert.equal((await request(handler, { path: '/unknown' })).status, 404);
  const missing = await request(handler);
  const challenge = 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"';
  assert.equal(missing.status, 401); assert.equal(missing.headers['www-authenticate'], challenge);
  for (const authorization of ['Bearer ' + 'a'.repeat(64), 'Bearer ' + 'a'.repeat(8193), 'Basic xyz']) {
    const res = await request(handler, { headers: { authorization } });
    assert.equal(res.status, 401); assert.equal(res.headers['www-authenticate'], challenge + ', error="invalid_token"');
  }
  const duplicate = await request(handler, { headers: authorized, rawHeaders: ['Authorization', `Bearer ${token}`, 'aUtHoRiZaTiOn', 'Bearer bad'] });
  assert.equal(duplicate.status, 401);
  for (const origin of ['', 'https://example.com']) assert.equal((await request(handler, { headers: { ...authorized, origin } })).status, 403);
  const scope = await request(handler, { headers: { authorization: `Bearer ${await sign({ scope: '' })}` } });
  assert.equal(scope.status, 403); assert.equal(scope.headers['www-authenticate'], challenge + ', error="insufficient_scope", scope="alexa:read"');
  for (const method of ['GET', 'HEAD', 'DELETE', 'OPTIONS']) {
    const res = await request(handler, { method, headers: authorized });
    assert.equal(res.status, 405); assert.equal(res.headers.allow, 'POST');
  }
  for (const err of [new Error('network unavailable'), new errors.JWKSTimeout()]) {
    const res = await request(makeHandler(async () => { throw err; }), { headers: authorized });
    assert.equal(res.status, 503); assert.deepEqual(res.body, { error: 'temporarily_unavailable' });
    assert.equal(res.headers['retry-after'], '10'); assert.equal(res.headers['www-authenticate'], undefined);
  }
});

test('static handler keeps existing responses and auth order', async () => {
  const handler = createStaticHandler('static-test');
  const auth = { authorization: 'Bearer static-test' };
  assert.equal((await request(handler, { path: '/healthz', method: 'HEAD' })).status, 200);
  assert.equal((await request(handler, { path: '/other' })).status, 404);
  const missing = await request(handler, { headers: { origin: 'https://example.com' } });
  assert.equal(missing.status, 401); assert.deepEqual(missing.body, { error: 'Unauthorized' });
  assert.equal(missing.headers['www-authenticate'], 'Bearer');
  assert.equal((await request(handler, { headers: { ...auth, origin: 'https://example.com' } })).status, 403);
  const method = await request(handler, { method: 'GET', headers: auth });
  assert.equal(method.status, 405); assert.equal(method.headers.allow, 'POST');
});

async function connect(options) {
  const server = createServer(options);
  const client = new Client({ name: 'offline-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { server, client, close: async () => { await client.close(); await server.close(); } };
}

test('tool allowlist controls tools/list and tools/call via SDK', async () => {
  for (const allowedTools of [['alexa_list_devices'], new Set(['alexa_list_groups'])]) {
    const session = await connect({ allowedTools });
    try {
      assert.deepEqual((await session.client.listTools()).tools.map(x => x.name), [...allowedTools]);
      const denied = await session.client.callTool({ name: 'alexa_delete_group', arguments: { groupId: 'never-sent' } });
      assert.equal(denied.isError, true);
    } finally { await session.close(); }
  }
  const session = await connect();
  try { assert.deepEqual((await session.client.listTools()).tools.map(x => x.name), toolNames()); }
  finally { await session.close(); }
});

test('audit emits exactly one safe JSON record per tool execution', async () => {
  const original = AlexaClient.prototype.getDevices;
  const stderr = console.error;
  const lines = [];
  console.error = line => lines.push(line);
  const session = await connect({ allowedTools: ['alexa_list_devices'], audit: { sub: 'user', clientId: 'client' } });
  try {
    AlexaClient.prototype.getDevices = async () => [{ secret: 'must-not-log' }];
    await session.client.callTool({ name: 'alexa_list_devices', arguments: {} });
    AlexaClient.prototype.getDevices = async () => { throw new Error('must-not-log'); };
    await session.client.callTool({ name: 'alexa_list_devices', arguments: {} });
    assert.deepEqual(lines.map(x => JSON.parse(x)), [true, false].map(ok => ({ event: 'oauth_tool_call', sub: 'user', client: 'client', tool: 'alexa_list_devices', ok })));
  } finally { AlexaClient.prototype.getDevices = original; console.error = stderr; await session.close(); }
});

// Exercise the OAuth allowlist propagation and real MCP registration together.
async function oauthMcp(action) {
  const handler = createOAuthHandler(config, { keySet, handleMcp: async (_req, res, options) => {
    const session = await connect(options);
    try { await action(session.client); }
    finally { await session.close(); }
    res.writeHead(200, {}); res.end('{}');
  } });
  assert.equal((await request(handler, { headers: authorized })).status, 200);
}

test('guard tools list contains exactly the one configured OAuth tool', async () => {
  await oauthMcp(async client => {
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['alexa_list_devices']);
  });
});

test('guard tools call rejects excluded tool without contacting Amazon', async () => {
  const original = AlexaClient.prototype.deleteSmarthomeGroup;
  let calls = 0;
  AlexaClient.prototype.deleteSmarthomeGroup = async () => { calls++; };
  try {
    await oauthMcp(async client => {
      const result = await client.callTool({ name: 'alexa_delete_group', arguments: { groupId: 'offline' } });
      assert.equal(result.isError, true);
      assert.equal(calls, 0);
    });
  } finally { AlexaClient.prototype.deleteSmarthomeGroup = original; }
});

const unavailable = { ok: false, status: 503, error: 'temporarily_unavailable' };
function cachedVerifier(fetchJwks) {
  let time = Date.now();
  return { verify: createTokenVerifier(config, { fetchJwks, now: () => time }),
    advance: ms => { time += ms; } };
}

test('JWKS first download succeeds then refresh failure uses good cached keys', async () => {
  let calls = 0;
  const cached = cachedVerifier(async () => {
    if (++calls > 1) throw new Error('secret-token-must-not-log');
    return { keys: [jwk] };
  });
  assert.equal((await cached.verify(token)).ok, true);
  cached.advance(10 * 60 * 1000);
  assert.equal((await cached.verify(token)).ok, true);
  assert.equal(calls, 1);
  cached.advance(1);
  const lines = [];
  const original = console.error;
  console.error = line => lines.push(line);
  try { assert.equal((await cached.verify(token)).ok, true); }
  finally { console.error = original; }
  assert.equal(calls, 2);
  assert.deepEqual(lines, ['JWKS refresh failed; using cached keys']);
});

test('JWKS failure without cache returns 503 and Retry-After', async () => {
  const handler = createOAuthHandler(config, { fetchJwks: async () => { throw new Error('offline'); } });
  const res = await request(handler, { headers: authorized });
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { error: 'temporarily_unavailable' });
  assert.equal(res.headers['retry-after'], '10');
});

test('JWKS cache older than 24 hours with failed refresh returns 503', async () => {
  let calls = 0;
  const cached = cachedVerifier(async () => {
    if (++calls > 1) throw new Error('offline');
    return { keys: [jwk] };
  });
  assert.equal((await cached.verify(token)).ok, true);
  cached.advance(24 * 60 * 60 * 1000 + 1);
  assert.deepEqual(await cached.verify(token), unavailable);
  assert.equal(calls, 2);
});

test('JWKS new kid refreshes after rotation and validates', async () => {
  let calls = 0;
  const cached = cachedVerifier(async () => ({ keys: [{ ...jwk, kid: ++calls === 1 ? 'test' : 'rotated' }] }));
  assert.equal((await cached.verify(token)).ok, true);
  const rotated = await new SignJWT({ ...claims, exp: Math.floor(Date.now() / 1000) + 120 })
    .setProtectedHeader({ typ: 'at+jwt', alg: 'ES384', kid: 'rotated' }).sign(privateKey);
  assert.equal((await cached.verify(rotated)).ok, true);
  assert.equal(calls, 2);
});

test('JWKS fresh unknown kid is 401 and forced refreshes have 30s cooldown', async () => {
  let calls = 0;
  const cached = cachedVerifier(async () => { calls++; return { keys: [jwk] }; });
  assert.equal((await cached.verify(token)).ok, true);
  const unknown = await new SignJWT({ ...claims, exp: Math.floor(Date.now() / 1000) + 120 })
    .setProtectedHeader({ typ: 'at+jwt', alg: 'ES384', kid: 'unknown' }).sign(privateKey);
  assert.equal((await cached.verify(unknown)).status, 401);
  assert.equal((await cached.verify(unknown)).status, 401);
  assert.equal(calls, 2);
  cached.advance(30000);
  assert.equal((await cached.verify(unknown)).status, 401);
  assert.equal(calls, 3);
});

test('JWKS concurrent initial and stale requests share one download', async () => {
  let calls = 0;
  let release;
  const cached = cachedVerifier(() => { calls++; return new Promise(resolve => { release = resolve; }); });
  for (let round = 0; round < 2; round++) {
    const results = Array.from({ length: 12 }, () => cached.verify(token));
    assert.equal(calls, round + 1);
    release({ keys: [jwk] });
    assert.ok((await Promise.all(results)).every(result => result.ok));
    cached.advance(600001);
  }
});

test('JWKS malformed downloads never replace good cache', async () => {
  for (const bad of [null, {}, { keys: [] }, { keys: [null] }]) {
    assert.deepEqual(await createTokenVerifier(config, { fetchJwks: async () => bad })(token), unavailable);
    let calls = 0;
    const cached = cachedVerifier(async () => ++calls === 1 ? { keys: [jwk] } : bad);
    assert.equal((await cached.verify(token)).ok, true);
    cached.advance(600001);
    const stderr = console.error;
    const lines = [];
    console.error = line => lines.push(line);
    try { assert.equal((await cached.verify(token)).ok, true); }
    finally { console.error = stderr; }
    assert.equal(calls, 2);
    assert.equal(lines.length, 1);
  }
});

function fakeHttps(status, body, inspect = () => {}) {
  return (url, options, callback) => {
    assert.equal(url, config.jwksUrl);
    assert.equal(options.autoSelectFamily, true);
    assert.equal(options.autoSelectFamilyAttemptTimeout, 2000);
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => queueMicrotask(() => {
      const res = new EventEmitter();
      res.statusCode = status;
      res.destroy = () => {};
      callback(res);
      inspect(res);
      res.emit('data', Buffer.from(body));
      res.emit('end');
    });
    return req;
  };
}

test('JWKS HTTPS downloader enforces status, JSON, nonempty keys and 64 KiB limit', async () => {
  assert.deepEqual(await downloadJwks(config.jwksUrl, { request: fakeHttps(200, JSON.stringify({ keys: [jwk] })) }), { keys: [jwk] });
  for (const [status, body] of [[302, '{}'], [500, '{}'], [200, 'no json'], [200, '{"keys":[]}'], [200, 'x'.repeat(65537)]]) {
    await assert.rejects(downloadJwks(config.jwksUrl, { request: fakeHttps(status, body) }));
  }
});

test('JWKS HTTPS downloader total deadline destroys stalled request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let destroyed = false;
  const pending = downloadJwks(config.jwksUrl, { request: () => {
    const req = new EventEmitter();
    req.end = () => {};
    req.destroy = () => { destroyed = true; };
    return req;
  } });
  const rejection = assert.rejects(pending, /timed out/);
  t.mock.timers.tick(10000);
  await rejection;
  assert.equal(destroyed, true);
});

test('JWKS forced refresh failure keeps known keys and rejects unknown kid as 401', async () => {
  let calls = 0;
  const cached = cachedVerifier(async () => {
    if (++calls > 1) throw new Error('offline');
    return { keys: [jwk] };
  });
  assert.equal((await cached.verify(token)).ok, true);
  const unknown = await new SignJWT({ ...claims, exp: Math.floor(Date.now() / 1000) + 120 })
    .setProtectedHeader({ typ: 'at+jwt', alg: 'ES384', kid: 'unknown' }).sign(privateKey);
  const stderr = console.error;
  console.error = () => {};
  try {
    const results = await Promise.all(Array.from({ length: 8 }, () => cached.verify(unknown)));
    assert.ok(results.every(result => result.status === 401));
    assert.equal((await cached.verify(token)).ok, true);
    assert.equal(calls, 2);
  } finally { console.error = stderr; }
});


test('JWKS concurrent rotated kid requests all await the same forced refresh', async () => {
  let calls = 0;
  let release;
  const cached = cachedVerifier(async () => {
    if (++calls === 1) return { keys: [jwk] };
    return new Promise(resolve => { release = resolve; });
  });
  assert.equal((await cached.verify(token)).ok, true);
  const rotated = await new SignJWT({ ...claims, exp: Math.floor(Date.now() / 1000) + 120 })
    .setProtectedHeader({ typ: 'at+jwt', alg: 'ES384', kid: 'rotated' }).sign(privateKey);
  const first = cached.verify(rotated);
  // Let the first request reach the forced download before adding contenders.
  while (!release) await Promise.resolve();
  const others = Array.from({ length: 8 }, () => cached.verify(rotated));
  release({ keys: [{ ...jwk, kid: 'rotated' }] });
  assert.ok((await Promise.all([first, ...others])).every(result => result.ok));
  assert.equal(calls, 2);
});

test('JWKS negative cache shares preload failure across concurrent and sequential requests for 15s', async () => {
  let calls = 0;
  let time = 0;
  const handler = createOAuthHandler(config, { now: () => time, fetchJwks: async () => {
    calls++;
    throw new Error('offline');
  } });
  const responses = await Promise.all(Array.from({ length: 50 }, () => request(handler, { headers: authorized })));
  assert.ok(responses.every(res => res.status === 503));
  for (let i = 0; i < 10; i++) assert.equal((await request(handler, { headers: authorized })).status, 503);
  time = 14999;
  assert.equal((await request(handler, { headers: authorized })).status, 503);
  assert.equal(calls, 1);
  time = 15000;
  assert.equal((await request(handler, { headers: authorized })).status, 503);
  assert.equal(calls, 2);
});

test('OAuth startup preloads JWKS without waiting for availability', async () => {
  let calls = 0;
  let release;
  const handler = createOAuthHandler(config, { fetchJwks: () => {
    calls++;
    return new Promise(resolve => { release = resolve; });
  } });
  assert.equal(calls, 1);
  assert.equal((await request(handler, { path: '/healthz', method: 'GET' })).status, 200);
  release({ keys: [jwk] });
  assert.equal((await request(handler, { method: 'GET', headers: authorized })).status, 405);
  assert.equal(calls, 1);
});

test('JWT rejects typ JWT, multiple audiences, none, HS256, future nbf and unknown crit', async () => {
  const payload = { ...claims, exp: Math.floor(Date.now() / 1000) + 120 };
  const wrongType = await new SignJWT(payload).setProtectedHeader({ alg: 'ES384', kid: 'test', typ: 'JWT' }).sign(privateKey);
  const hs = await new SignJWT(payload).setProtectedHeader({ alg: 'HS256', typ: 'at+jwt' }).sign(new Uint8Array(32));
  const none = [Buffer.from(JSON.stringify({ alg: 'none', typ: 'at+jwt' })).toString('base64url'), Buffer.from(JSON.stringify(payload)).toString('base64url'), ''].join('.');
  const crit = await new SignJWT(payload).setProtectedHeader({ alg: 'ES384', kid: 'test', typ: 'at+jwt', crit: ['custom'], custom: true })
    .sign(privateKey, { crit: { custom: true } });
  for (const value of [wrongType, hs, none, crit, await sign({ nbf: Math.floor(Date.now() / 1000) + 120 }),
    await sign({ aud: [config.resource, 'https://other.example.com/mcp'] }), await sign({ aud: [config.resource, config.resource] })]) {
    assert.equal((await verify(value)).status, 401);
  }
  assert.equal((await verify(await sign({ aud: [config.resource] }))).ok, true);
});

test('issuer and audience retain exact validated configured strings', async () => {
  const exact = loadOAuthConfig({ ...env, OAUTH_ISSUER: 'https://auth.example.com', OAUTH_RESOURCE: 'https://MCP.example.com:443/mcp' });
  assert.equal(exact.issuer, 'https://auth.example.com');
  assert.equal(exact.resource, 'https://MCP.example.com:443/mcp');
  const check = createTokenVerifier(exact, keySet);
  assert.equal((await check(await sign({ iss: exact.issuer, aud: exact.resource }))).ok, true);
  assert.equal((await check(await sign({ iss: new URL(exact.issuer).href, aud: exact.resource }))).status, 401);
  assert.equal((await check(await sign({ iss: exact.issuer, aud: new URL(exact.resource).href }))).status, 401);
});

async function withHttp(handler, action) {
  const server = createHttpServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const send = ({ path = '/mcp', method = 'POST', headers = authorized, body = '{}' } = {}) => new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: server.address().port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
  try { await action(send); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test('real OAuth HTTP server challenges missing/duplicate Authorization and serves metadata', async () => {
  await withHttp(createOAuthHandler(config, { keySet }), async send => {
    const missing = await send({ headers: {} });
    assert.equal(missing.status, 401);
    assert.match(missing.headers['www-authenticate'], /resource_metadata="https:\/\/mcp.example.com\/\.well-known\/oauth-protected-resource\/mcp"/);
    const duplicate = await send({ headers: ['Authorization', `Bearer ${token}`, 'authorization', `Bearer ${token}`] });
    // Newer Node versions reject the duplicate header in the HTTP parser (400) before the handler sees it (401).
    assert.ok([400, 401].includes(duplicate.status), `unexpected ${duplicate.status}`);
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const res = await send({ path, method: 'GET', headers: {} });
      assert.equal(res.status, 200);
      assert.equal(JSON.parse(res.body).resource, config.resource);
    }
  });
});

test('real OAuth serveMcp rejects batches, oversized byte bodies and invalid JSON; tools/list succeeds', async () => {
  await withHttp(createOAuthHandler(config, { keySet }), async send => {
    const message = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const headers = { ...authorized, accept: 'application/json, text/event-stream' };
    for (const [body, status] of [
      [JSON.stringify([message]), 400], ['{"broken":', 400],
      [JSON.stringify({ ...message, padding: 'é'.repeat(33000) }), 413],
      ['x'.repeat(65537), 413], ['null', 400], ['42', 400],
    ]) {
      // Chunked encoding: the application must count actual bytes without Content-Length.
      const response = await send({ headers: { ...headers, 'transfer-encoding': 'chunked' }, body });
      assert.equal(response.status, status, response.body);
    }
    assert.equal((await send({ headers: { ...headers, 'content-type': 'text/plain' }, body: '{}' })).status, 415);
    const listed = await send({ headers, body: JSON.stringify(message) });
    assert.equal(listed.status, 200, listed.body);
    assert.deepEqual(JSON.parse(listed.body).result.tools.map(tool => tool.name), ['alexa_list_devices']);
    const exactLimit = JSON.stringify(message).padEnd(65536, ' ');
    assert.equal((await send({ headers, body: exactLimit })).status, 200);
  });
});

test('OAuth audits denials safely and blocked tool calls through real serveMcp', async () => {
  const stderr = console.error;
  const lines = [];
  console.error = line => lines.push(JSON.parse(line));
  try {
    const handler = createOAuthHandler(config, { keySet });
    await request(handler);
    await request(handler, { headers: { ...authorized, origin: 'secret-origin' } });
    await request(handler, { headers: { authorization: 'Bearer secret-token' } });
    await request(handler, { headers: { authorization: `Bearer ${await sign({ sub: 'other' })}` } });
    await request(handler, { headers: { authorization: `Bearer ${await sign({ scope: '' })}` } });
    await request(createOAuthHandler(config, { keySet: async () => { throw new Error('secret-error'); } }), { headers: authorized });
    const result = await request(handler, { headers: { ...authorized, host: 'localhost', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'alexa_delete_group', arguments: { secret: 'not-logged' } } }) });
    assert.equal(result.status, 200);
    assert.equal(result.body.result.isError, true);
    assert.deepEqual(lines, [
      { event: 'oauth_denied', status: 401, reason: 'unauthorized' },
      { event: 'oauth_denied', status: 403, reason: 'Origin not allowed' },
      { event: 'oauth_denied', status: 401, reason: 'invalid_token' },
      { event: 'oauth_denied', status: 403, reason: 'access_denied', sub: 'other', client: 'client' },
      { event: 'oauth_denied', status: 403, reason: 'insufficient_scope', sub: 'user', client: 'client' },
      { event: 'oauth_denied', status: 503, reason: 'temporarily_unavailable' },
      { event: 'oauth_tool_blocked', sub: 'user', client: 'client', tool: 'alexa_delete_group' },
    ]);
  } finally { console.error = stderr; }
});

test('OAuth handler contains unexpected errors before and after response headers', async () => {
  const handler = createOAuthHandler(config, { keySet, handleMcp: async () => { throw new Error('secret'); } });
  assert.equal((await request(handler, { headers: authorized })).status, 500);
  const afterHeaders = createOAuthHandler(config, { keySet, handleMcp: async (_req, res) => {
    res.writeHead(200, {});
    throw new Error('secret');
  } });
  assert.equal((await request(afterHeaders, { headers: authorized })).status, 200);
});


test('OAuth body validation and parsedBody work with real serveMcp without a socket', async () => {
  const handler = createOAuthHandler(config, { keySet });
  const headers = { ...authorized, host: 'localhost', accept: 'application/json, text/event-stream' };
  const message = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  for (const [body, status] of [
    [`[${message}]`, 400], ['{"bad":', 400], ['x'.repeat(65537), 413],
    [JSON.stringify({ padding: 'é'.repeat(33000) }), 413], ['null', 400], ['42', 400],
  ]) assert.equal((await request(handler, { headers, body })).status, status);
  // A false Content-Length must not bypass the actual-byte limit.
  assert.equal((await request(handler, { headers: { ...headers, 'content-length': '1' }, body: 'x'.repeat(65537) })).status, 413);
  for (const contentType of [undefined, 'text/plain', 'application/jsonp']) {
    assert.equal((await request(handler, { headers: { ...headers, 'content-type': contentType }, body: message })).status, 415);
  }
  const result = await request(handler, { headers, body: message });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.result.tools.map(tool => tool.name), ['alexa_list_devices']);
  assert.equal((await request(handler, { headers: { ...headers, 'content-type': 'application/json; charset=utf-8' }, body: message.padEnd(65536, ' ') })).status, 200);
});
