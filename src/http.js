import { createServer as createHttpServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './server.js';

const token = process.env.MCP_ACCESS_TOKEN;
// Require at least 32 random bytes encoded as hex or base64/base64url.
const isHex = typeof token === 'string' && /^[a-f\d]{64,}$/i.test(token) && token.length % 2 === 0;
const isBase64 = typeof token === 'string' && /^[A-Za-z\d+/_-]{43,}={0,2}$/.test(token);
const tokenBytes = isHex ? Buffer.from(token, 'hex') : isBase64 ? Buffer.from(token, 'base64') : null;
if (!tokenBytes || tokenBytes.length < 32 || new Set(tokenBytes).size < 16) {
  throw new Error('MCP_ACCESS_TOKEN must contain at least 32 random bytes encoded as hex or base64.');
}
const expected = createHash('sha256').update(token).digest();
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

function reply(res, status, message, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(message));
}

const httpServer = createHttpServer(async (req, res) => {
  const pathname = req.url?.split('?')[0];
  if (pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
    reply(res, 200, { status: 'ok' });
    return;
  }
  if (pathname !== '/mcp') {
    reply(res, 404, { error: 'Not found' });
    return;
  }
  const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || '');
  const supplied = createHash('sha256').update(match?.[1] || '').digest();
  if (!match || !timingSafeEqual(expected, supplied)) {
    reply(res, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
    return;
  }
  // This server has no browser clients or session streams.
  if (req.headers.origin) {
    reply(res, 403, { error: 'Origin not allowed' });
    return;
  }
  if (req.method !== 'POST') {
    reply(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
    return;
  }
  // Each request owns its MCP server and transport; only the Alexa client is shared.
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.once('close', () => { void server.close().catch(() => {}); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch {
    if (!res.headersSent) reply(res, 500, { error: 'Internal server error' });
    else res.end();
    await server.close().catch(() => {});
  }
});

httpServer.listen(port, '0.0.0.0', () => {
  console.error(`Alexa MCP HTTP server listening on port ${port}`);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10000).unref();
  });
}
