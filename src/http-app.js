import { createHash, timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './server.js';

export function reply(res, status, message, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(message));
}

export function createStaticHandler(token) {
  const expected = createHash('sha256').update(token).digest();
  return async (req, res) => {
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
    await serveMcp(req, res);
  };
}

export async function serveMcp(req, res, options, parsedBody) {
  // Each request owns its MCP server and transport; only the Alexa client is shared.
  const server = createServer(options);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.once('close', () => { void server.close().catch(() => {}); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  } catch {
    if (!res.headersSent) reply(res, 500, { error: 'Internal server error' });
    else res.end();
    await server.close().catch(() => {});
  }
}
