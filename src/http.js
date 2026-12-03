import { createServer as createHttpServer } from 'node:http';
import { createStaticHandler } from './http-app.js';
import { loadOAuthConfig, createOAuthHandler } from './oauth.js';

const token = process.env.MCP_ACCESS_TOKEN;
// Require at least 32 random bytes encoded as hex or base64/base64url.
const isHex = typeof token === 'string' && /^[a-f\d]{64,}$/i.test(token) && token.length % 2 === 0;
const isBase64 = typeof token === 'string' && /^[A-Za-z\d+/_-]{43,}={0,2}$/.test(token);
const tokenBytes = isHex ? Buffer.from(token, 'hex') : isBase64 ? Buffer.from(token, 'base64') : null;
if (!tokenBytes || tokenBytes.length < 32 || new Set(tokenBytes).size < 16) {
  throw new Error('MCP_ACCESS_TOKEN must contain at least 32 random bytes encoded as hex or base64.');
}
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const oauthConfig = loadOAuthConfig(process.env);
const httpServer = createHttpServer(createStaticHandler(token));
const listeners = [httpServer];
if (oauthConfig) {
  const oauthServer = createHttpServer({ maxHeaderSize: 16384 }, createOAuthHandler(oauthConfig));
  oauthServer.requestTimeout = 30000;
  oauthServer.headersTimeout = 15000;
  listeners.push(oauthServer);
  oauthServer.listen(oauthConfig.port, '0.0.0.0', () => {
    console.error(`Alexa MCP OAuth server listening on port ${oauthConfig.port}`);
  });
}

httpServer.listen(port, '0.0.0.0', () => {
  console.error(`Alexa MCP HTTP server listening on port ${port}`);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    let pending = listeners.length;
    for (const listener of listeners) listener.close(() => {
      if (--pending === 0) process.exit(0);
    });
    setTimeout(() => process.exit(0), 10000).unref();
  });
}
