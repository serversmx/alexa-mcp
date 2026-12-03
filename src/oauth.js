import { request as httpsRequest } from 'node:https';
import { createLocalJWKSet, jwtVerify, errors } from 'jose';
import { toolNames } from './server.js';
import { reply, serveMcp } from './http-app.js';

export function loadOAuthConfig(env) {
  if (!Object.keys(env).some(name => name.startsWith('OAUTH_') && env[name] !== undefined)) return null;
  const required = name => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing ${name}`);
    return value;
  };
  const secureUrl = name => {
    const value = required(name);
    let url;
    try { url = new URL(value); } catch { throw new Error(`Invalid ${name}: HTTPS URL required`); }
    if (url.protocol !== 'https:' || url.username || url.password || value.includes('?') || value.includes('#')) {
      throw new Error(`Invalid ${name}: HTTPS without credentials, query or fragment required`);
    }
    return url;
  };
  const resource = secureUrl('OAUTH_RESOURCE');
  if (resource.pathname !== '/mcp') throw new Error('OAUTH_RESOURCE path must be /mcp');
  const issuer = secureUrl('OAUTH_ISSUER');
  const jwks = secureUrl('OAUTH_JWKS_URL');
  if (jwks.origin !== issuer.origin) throw new Error('OAUTH_JWKS_URL must have the same origin as OAUTH_ISSUER');
  const list = name => {
    const items = required(name).split(',').map(x => x.trim());
    if (items.some(x => !x || x.includes('*'))) throw new Error(`Invalid ${name}: nonempty explicit list without '*' required`);
    return new Set(items);
  };
  const subjects = list('OAUTH_ALLOWED_SUBJECTS');
  const clientIds = list('OAUTH_ALLOWED_CLIENT_IDS');
  const allowedTools = list('OAUTH_ALLOWED_TOOLS');
  const names = new Set(toolNames());
  for (const name of allowedTools) if (!names.has(name)) throw new Error(`Unknown OAUTH_ALLOWED_TOOLS tool: ${name}`);
  const scope = required('OAUTH_SCOPE');
  if (!/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope)) throw new Error('OAUTH_SCOPE must be one scope token');
  const portText = required('OAUTH_PORT');
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) throw new Error('OAUTH_PORT must be an integer between 1 and 65535');
  if (port === Number(env.PORT || 3000)) throw new Error('OAUTH_PORT must differ from PORT');
  const algorithms = env.OAUTH_JWT_ALGORITHMS === undefined ? ['ES384'] : required('OAUTH_JWT_ALGORITHMS').split(',').map(x => x.trim());
  if (algorithms.some(x => !['ES256', 'ES384', 'RS256'].includes(x))) throw new Error('Invalid OAUTH_JWT_ALGORITHMS: only ES256, ES384, RS256 supported');
  return { resource: required('OAUTH_RESOURCE'), issuer: required('OAUTH_ISSUER'), jwksUrl: jwks.href, scope, subjects, clientIds, allowedTools, port, algorithms };
}

const tokenFaults = ['JWTExpired', 'JWTClaimValidationFailed', 'JWTInvalid', 'JWSInvalid',
  'JWSSignatureVerificationFailed', 'JOSEAlgNotAllowed', 'JOSENotSupported', 'JWKSNoMatchingKey',
  'JWKSMultipleMatchingKeys', 'JWEInvalid', 'JWEDecryptionFailed'];
const invalid = () => ({ ok: false, status: 401, error: 'invalid_token' });

const JWKS_MAX_AGE = 10 * 60 * 1000;
const JWKS_STALE_LIMIT = 24 * 60 * 60 * 1000;
const JWKS_COOLDOWN = 30 * 1000;
const JWKS_NEGATIVE_TTL = 15 * 1000;

function validateJwks(jwks) {
  if (!Array.isArray(jwks?.keys) || jwks.keys.length === 0) throw new Error('Invalid JWKS');
  return createLocalJWKSet(jwks);
}

// A total deadline includes DNS, connection establishment and the entire body.
export function downloadJwks(url, { request = httpsRequest } = {}) {
  return new Promise((resolve, reject) => {
    let req;
    let response;
    const timer = setTimeout(() => fail(new Error('JWKS download timed out')), 10000);
    const fail = err => {
      clearTimeout(timer);
      reject(err);
      response?.destroy();
      req?.destroy();
    };
    try {
      req = request(url, {
        method: 'GET', autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 2000,
        headers: { Accept: 'application/json' },
      }, res => {
        response = res;
        res.on('error', fail);
        res.on('aborted', () => fail(new Error('Incomplete JWKS response')));
        if (res.statusCode !== 200) return fail(new Error('Unexpected JWKS status'));
        const chunks = [];
        let size = 0;
        res.on('data', chunk => {
          size += chunk.length;
          if (size > 64 * 1024) return fail(new Error('JWKS response too large'));
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const jwks = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            validateJwks(jwks);
            clearTimeout(timer);
            resolve(jwks);
          } catch (err) { fail(err); }
        });
      });
      req.on('error', fail);
      req.end();
    } catch (err) { fail(err); }
  });
}

export function createJwksResolver(config, { fetchJwks = downloadJwks, now = Date.now } = {}) {
  let local;
  let updatedAt;
  let pending;
  let lastForcedAt = -Infinity;
  let lastAttemptAt = -Infinity;
  let failedAt = -Infinity;
  const usable = () => local && now() - updatedAt < JWKS_STALE_LIMIT;
  const refresh = () => {
    if (!usable() && now() - failedAt < JWKS_NEGATIVE_TTL) return Promise.reject(new Error('JWKS unavailable'));
    if (!pending) {
      lastAttemptAt = now();
      pending = (async () => {
        try {
          const next = validateJwks(await fetchJwks(config.jwksUrl));
          local = next;
          updatedAt = now();
          failedAt = -Infinity;
        } catch {
          if (!usable()) {
            failedAt = now();
            throw new Error('JWKS unavailable');
          }
          console.error('JWKS refresh failed; using cached keys');
        }
      })().finally(() => { pending = undefined; });
    }
    return pending;
  };
  const resolve = async (header, token) => {
    // Without usable keys, wait for the download. With usable but old keys, refresh in the background
    // (at most once per cooldown) so a slow or failing JWKS host never delays requests.
    const needsRefresh = !usable();
    if (needsRefresh) await refresh();
    else if (now() - updatedAt > JWKS_MAX_AGE && now() - lastAttemptAt >= JWKS_COOLDOWN) void refresh().catch(() => {});
    // A concurrent refresh must not extend the lifetime of expired keys.
    if (!usable()) throw new Error('JWKS unavailable');
    try {
      return await local(header, token);
    } catch (err) {
      if (!(err instanceof errors.JWKSNoMatchingKey)) throw err;
      // An unknown kid waits for a download already in flight (it may bring the rotated key).
      if (pending) {
        await pending.catch(() => {});
        return local(header, token);
      }
      if (needsRefresh || now() - lastForcedAt < JWKS_COOLDOWN) throw err;
      lastForcedAt = now();
      await refresh();
      return local(header, token);
    }
  };
  resolve.preload = refresh;
  return resolve;
}

export function createTokenVerifier(config, options = {}) {
  // Keep support for an explicitly supplied local resolver.
  const keySet = typeof options === 'function' ? options : options.keySet ?? createJwksResolver(config, options);
  return async token => {
    if (token.length > 8192) return invalid();
    let payload;
    try {
      ({ payload } = await jwtVerify(token, keySet, {
        issuer: config.issuer, audience: config.resource, algorithms: config.algorithms,
        typ: 'at+jwt', requiredClaims: ['iss', 'aud', 'sub', 'exp'], clockTolerance: 5,
      }));
    } catch (err) {
      if (tokenFaults.some(name => err instanceof errors[name])) return invalid();
      return { ok: false, status: 503, error: 'temporarily_unavailable' };
    }
    const identity = { sub: payload.sub, client: typeof (payload.client_id ?? payload.azp) === 'string' ? (payload.client_id ?? payload.azp) : undefined };
    const denied = result => ({ ...result, ...identity });
    if (Array.isArray(payload.aud) && (payload.aud.length !== 1 || payload.aud[0] !== config.resource)) return denied(invalid());
    for (const name of ['client_id', 'azp']) {
      if (payload[name] !== undefined && (typeof payload[name] !== 'string' || !payload[name])) return denied(invalid());
    }
    const clientId = payload.client_id ?? payload.azp;
    if (!clientId || (payload.client_id !== undefined && payload.azp !== undefined && payload.client_id !== payload.azp)) return denied(invalid());
    if (!config.subjects.has(payload.sub) || !config.clientIds.has(clientId)) {
      return denied({ ok: false, status: 403, error: 'access_denied' });
    }
    if (typeof payload.scope !== 'string' || !payload.scope.split(/ +/).includes(config.scope)) {
      return denied({ ok: false, status: 403, error: 'insufficient_scope' });
    }
    return { ok: true, sub: payload.sub, clientId };
  };
}

export function createOAuthHandler(config, { handleMcp = serveMcp, ...options } = {}) {
  const keySet = options.keySet ?? createJwksResolver(config, options);
  // Warm the cache without delaying listener startup or leaking a rejected promise.
  if (!options.keySet) void keySet.preload().catch(() => {});
  const verify = createTokenVerifier(config, { keySet });
  const metadataUrl = `${new URL(config.resource).origin}/.well-known/oauth-protected-resource/mcp`;
  const failure = (res, result) => {
    console.error(JSON.stringify({ event: 'oauth_denied', status: result.status,
      reason: result.error || 'unauthorized', sub: result.sub, client: result.client }));
    let challenge = `Bearer resource_metadata="${metadataUrl}"`;
    if (result.error === 'invalid_token' || result.error === 'insufficient_scope') challenge += `, error="${result.error}"`;
    if (result.error === 'insufficient_scope') challenge += `, scope="${config.scope}"`;
    reply(res, result.status, { error: result.error || 'unauthorized' }, result.status === 503
      ? { 'Retry-After': '10' } : { 'WWW-Authenticate': challenge });
  };
  return async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const path = req.url?.split('?')[0];
      if (path === '/healthz' && ['GET', 'HEAD'].includes(req.method)) return reply(res, 200, { status: 'ok' });
      if (['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'].includes(path) && req.method === 'GET') {
        return reply(res, 200, { resource: config.resource, authorization_servers: [config.issuer],
          scopes_supported: [config.scope], bearer_methods_supported: ['header'], resource_name: 'Alexa MCP' });
      }
      if (path !== '/mcp') return reply(res, 404, { error: 'Not found' });
      if (req.headers.origin !== undefined) return failure(res, { status: 403, error: 'Origin not allowed' });
      const count = req.rawHeaders.filter((value, i) => i % 2 === 0 && value.toLowerCase() === 'authorization').length;
      if (count > 1) return failure(res, invalid());
      const authorization = req.headers.authorization;
      if (!authorization) return failure(res, { status: 401 });
      const match = /^Bearer ([^\s]+)$/i.exec(authorization);
      if (!match) return failure(res, invalid());
      const identity = await verify(match[1]);
      if (!identity.ok) return failure(res, identity);
      if (req.method !== 'POST') return reply(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
      if (typeof req.headers['content-type'] !== 'string' || req.headers['content-type'].split(';')[0].trim().toLowerCase() !== 'application/json') {
        return reply(res, 415, { error: 'Content-Type must be application/json' });
      }
      const chunks = [];
      let size = 0;
      // Read bytes as received; Content-Length is never used to enforce the limit.
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > 64 * 1024) {
          // Drain the rest without buffering it; Connection: close ends the upload after the 413.
          req.resume();
          return reply(res, 413, { error: 'Request body too large' }, { Connection: 'close' });
        }
        chunks.push(bytes);
      }
      let parsedBody;
      try { parsedBody = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return reply(res, 400, { error: 'Invalid JSON' }); }
      if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
        return reply(res, 400, { error: 'JSON-RPC object required' });
      }
      if (parsedBody.method === 'tools/call' && typeof parsedBody.params?.name === 'string' && !config.allowedTools.has(parsedBody.params.name)) {
        console.error(JSON.stringify({ event: 'oauth_tool_blocked', sub: identity.sub,
          client: identity.clientId, tool: parsedBody.params.name.slice(0, 100) }));
      }
      await handleMcp(req, res, { allowedTools: config.allowedTools, audit: { sub: identity.sub, clientId: identity.clientId } }, parsedBody);
    } catch {
      if (!res.headersSent) reply(res, 500, { error: 'Internal server error' });
      else res.end();
    }
  };
}
