/**
 * Authentication script for Alexa MCP Server.
 * Run this once to authenticate with Amazon.
 *
 * Usage: npm run auth
 *
 * Open http://localhost:3457 in your browser, pick the language and Amazon
 * site, then log in with your Amazon account. The credentials (and the chosen
 * language) are saved locally in auth.json.
 */

import Alexa from 'alexa-remote2';
import { writeFileSync, mkdirSync, existsSync, chmodSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';
import { createServer } from 'http';
import { resolveLanguage, resolveAmazonPage, languageOptions } from './locale.js';
import { renderPickerPage, parseChoice } from './auth-picker.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveAuthDir() {
  const envDir = process.env.ALEXA_MCP_AUTH_DIR;
  if (envDir) {
    return envDir.startsWith('~/') ? join(homedir(), envDir.slice(2)) : envDir;
  }
  return join(__dirname, '..', '.auth-data');
}

const AUTH_DIR = resolveAuthDir();
const AUTH_FILE = join(AUTH_DIR, 'auth.json');

if (!existsSync(AUTH_DIR)) {
  mkdirSync(AUTH_DIR, { recursive: true });
}

let DEFAULT_LANGUAGE;
let DEFAULT_AMAZON_PAGE;
try {
  // ALEXA_MCP_LANGUAGE / ALEXA_MCP_AMAZON_PAGE only pre-select the picker.
  DEFAULT_LANGUAGE = resolveLanguage();
  DEFAULT_AMAZON_PAGE = resolveAmazonPage();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const PICKER_PORT = 3457; // our language picker: the URL you open
const PROXY_PORT = 3458; // alexa-remote2's Amazon login proxy, started after the pick
const PICKER_URL = `http://localhost:${PICKER_PORT}`;
const PROXY_URL = `http://localhost:${PROXY_PORT}`;
const MAX_FORM_BYTES = 4096;

const alexa = new Alexa();
let LANGUAGE;
let AMAZON_PAGE;
let loginStarted = null; // promise: resolves when the Amazon login proxy is ready

/** Starts the Amazon login proxy once, with the chosen language and site. */
function startLogin(language, amazonPage) {
  if (loginStarted) return loginStarted;
  LANGUAGE = language;
  AMAZON_PAGE = amazonPage;
  console.log(`Language:    ${LANGUAGE}`);
  console.log(`Amazon site: ${AMAZON_PAGE}`);
  console.log('Starting Amazon sign-in...');
  console.log('');

  loginStarted = new Promise((onReady, onFailed) => {
    alexa.init(
      {
        cookie: '',
        proxyOnly: true,
        proxyOwnIp: 'localhost',
        proxyPort: PROXY_PORT,
        proxyListenBind: '0.0.0.0',
        amazonPage: AMAZON_PAGE,
        ...languageOptions(LANGUAGE),
        useWsMqtt: false,
        proxyLogLevel: 'warn',
      },
      (err) => {
        // The callback fires TWICE in proxyOnly mode:
        // 1st: with an error containing "Please open..." (proxy is ready)
        // 2nd: with null error after successful auth (cookie obtained)

        if (err) {
          const msg = err.message || String(err);

          // This is the expected "proxy ready" message - NOT a real error
          if (msg.includes('Please open') || msg.includes('browser')) {
            console.log('Amazon sign-in is ready. The browser was sent there; if not, open:');
            console.log(`  ${PROXY_URL}`);
            console.log('Waiting for authentication...');
            console.log('');
            onReady();
            return;
          }

          // Some accounts complete the cookie capture but fail the post-auth
          // device-registration step. If we got the cookie, persist it anyway —
          // the MCP server only needs the cookie to make API calls.
          if (alexa.cookie) {
            if (!existsSync(AUTH_DIR)) mkdirSync(AUTH_DIR, { recursive: true });
            const authData = {
              cookie: alexa.cookie,
              formerRegistrationData: alexa.cookieData || {},
              amazonPage: (alexa.cookieData && alexa.cookieData.amazonPage) || AMAZON_PAGE,
              language: LANGUAGE,
              authenticatedAt: new Date().toISOString(),
            };
            writeFileSync(AUTH_FILE, JSON.stringify(authData, null, 2), 'utf8');
            chmodSync(AUTH_FILE, 0o600);
            console.log('');
            console.log(`Post-auth warning: ${msg}`);
            console.log('Cookie captured and saved anyway.');
            console.log(`Credentials saved to: ${AUTH_FILE}`);
            setTimeout(() => process.exit(0), 1000);
            return;
          }

          // Real error without cookie
          console.error('Error during authentication:', msg);
          onFailed(new Error(msg)); // shows the error on the picker page if still waiting
          setTimeout(() => process.exit(1), 500);
          return;
        }

        // Success! Cookie obtained
        const authData = {
          cookie: alexa.cookie,
          formerRegistrationData: alexa.cookieData,
          amazonPage: (alexa.cookieData && alexa.cookieData.amazonPage) || AMAZON_PAGE,
          language: LANGUAGE,
          authenticatedAt: new Date().toISOString(),
        };

        writeFileSync(AUTH_FILE, JSON.stringify(authData, null, 2), 'utf8');
        chmodSync(AUTH_FILE, 0o600);

        console.log('');
        console.log('Authentication successful!');
        console.log(`Credentials saved to: ${AUTH_FILE}`);
        console.log('');
        console.log('You can now stop this process with Ctrl+C.');
        console.log('');

        setTimeout(() => process.exit(0), 2000);
      }
    );
  });
  return loginStarted;
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

function readForm(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_FORM_BYTES) {
        reject(new Error('Form too large.'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

const picker = createServer(async (req, res) => {
  const path = new URL(req.url, PICKER_URL).pathname;

  if (req.method === 'GET' && path === '/') {
    if (loginStarted) {
      // Already picked: go (back) to the Amazon sign-in.
      res.writeHead(302, { Location: PROXY_URL });
      return res.end();
    }
    return sendHtml(res, 200, renderPickerPage({ language: DEFAULT_LANGUAGE, amazonPage: DEFAULT_AMAZON_PAGE }));
  }

  if (req.method === 'POST' && path === '/start') {
    let choice;
    try {
      choice = parseChoice(await readForm(req));
    } catch (err) {
      return sendHtml(
        res,
        400,
        renderPickerPage({ language: DEFAULT_LANGUAGE, amazonPage: DEFAULT_AMAZON_PAGE, error: err.message })
      );
    }
    try {
      await startLogin(choice.language, choice.amazonPage);
      res.writeHead(303, { Location: PROXY_URL });
      return res.end();
    } catch (err) {
      return sendHtml(
        res,
        500,
        renderPickerPage({
          language: choice.language,
          amazonPage: choice.amazonPage,
          error: `Could not start Amazon sign-in: ${err.message}. Check the terminal.`,
        })
      );
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

picker.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PICKER_PORT} is already in use. Stop whatever uses it and try again.`);
  } else {
    console.error('Could not start the sign-in page:', err.message);
  }
  process.exit(1);
});

console.log('');
console.log('=== Alexa MCP Server - Authentication ===');
console.log('');

// Only this machine can reach the picker.
picker.listen(PICKER_PORT, '127.0.0.1', () => {
  console.log('Open this URL in your browser, pick your language and Amazon site,');
  console.log('then sign in with your Amazon account:');
  console.log('');
  console.log(`  ${PICKER_URL}`);
  console.log('');
});

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  process.exit(0);
});
