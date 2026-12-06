/**
 * The page npm run auth shows first: pick the language and Amazon site, then
 * continue to the Amazon login. No network or alexa-remote2 here, so it can be
 * tested on its own.
 */

import { normalizeLanguage, normalizeAmazonPage } from './locale.js';

/** Locales Alexa supports, with the Amazon site each one usually goes with. */
export const LANGUAGES = [
  { code: 'es-MX', label: 'Español (México)', site: 'amazon.com.mx' },
  { code: 'es-US', label: 'Español (Estados Unidos)', site: 'amazon.com' },
  { code: 'es-ES', label: 'Español (España)', site: 'amazon.es' },
  { code: 'en-US', label: 'English (United States)', site: 'amazon.com' },
  { code: 'en-GB', label: 'English (United Kingdom)', site: 'amazon.co.uk' },
  { code: 'en-CA', label: 'English (Canada)', site: 'amazon.ca' },
  { code: 'en-AU', label: 'English (Australia)', site: 'amazon.com.au' },
  { code: 'en-IN', label: 'English (India)', site: 'amazon.in' },
  { code: 'fr-FR', label: 'Français (France)', site: 'amazon.fr' },
  { code: 'fr-CA', label: 'Français (Canada)', site: 'amazon.ca' },
  { code: 'de-DE', label: 'Deutsch (Deutschland)', site: 'amazon.de' },
  { code: 'it-IT', label: 'Italiano (Italia)', site: 'amazon.it' },
  { code: 'pt-BR', label: 'Português (Brasil)', site: 'amazon.com.br' },
  { code: 'ja-JP', label: '日本語 (日本)', site: 'amazon.co.jp' },
  { code: 'hi-IN', label: 'हिन्दी (भारत)', site: 'amazon.in' },
];

export const AMAZON_SITES = [
  'amazon.com',
  'amazon.com.mx',
  'amazon.ca',
  'amazon.com.br',
  'amazon.co.uk',
  'amazon.de',
  'amazon.fr',
  'amazon.it',
  'amazon.es',
  'amazon.in',
  'amazon.co.jp',
  'amazon.com.au',
];

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function option(value, label, selected) {
  return `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

/**
 * The picker page. `language` and `amazonPage` are pre-selected; a value not
 * in the lists (set through the environment) is added so it stays selectable.
 */
export function renderPickerPage({ language, amazonPage, error } = {}) {
  const languages = LANGUAGES.some((l) => l.code === language)
    ? LANGUAGES
    : [...LANGUAGES, { code: language, label: language, site: amazonPage }];
  const sites = AMAZON_SITES.includes(amazonPage) ? AMAZON_SITES : [...AMAZON_SITES, amazonPage];
  const siteFor = Object.fromEntries(languages.map((l) => [l.code, l.site]));

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Alexa MCP Server - Sign in</title>
<style>
  :root { color-scheme: light dark; font-family: -apple-system, system-ui, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; }
  main { width: min(26rem, calc(100% - 2rem)); padding: 2rem; border: 1px solid #8884; border-radius: 12px; }
  h1 { font-size: 1.25rem; margin: 0 0 .25rem; }
  p { margin: 0 0 1.5rem; opacity: .75; line-height: 1.4; }
  label { display: block; font-weight: 600; margin: 1rem 0 .35rem; }
  select, button { width: 100%; font: inherit; padding: .6rem; border-radius: 8px; }
  select { border: 1px solid #8886; background: Field; color: FieldText; }
  .hint { font-weight: 400; font-size: .85rem; opacity: .7; margin-top: .35rem; }
  button { margin-top: 1.75rem; border: 0; background: #0a7cff; color: #fff; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: .6; cursor: progress; }
  .error { color: #d33; opacity: 1; }
</style>
</head>
<body>
<main>
  <h1>Alexa MCP Server</h1>
  <p>Choose the language for Alexa and the Amazon site of your account, then sign in with Amazon.</p>
  ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
  <form method="post" action="/start">
    <label for="language">Language</label>
    <select id="language" name="language">
      ${languages.map((l) => option(l.code, `${l.label} · ${l.code}`, l.code === language)).join('\n      ')}
    </select>
    <div class="hint">Used for the Amazon sign-in page and Alexa's replies.</div>
    <label for="amazonPage">Amazon site</label>
    <select id="amazonPage" name="amazonPage">
      ${sites.map((s) => option(s, s, s === amazonPage)).join('\n      ')}
    </select>
    <div class="hint">The Amazon store where your Alexa account was created.</div>
    <button type="submit">Continue to Amazon sign-in</button>
  </form>
</main>
<script>
  const siteFor = ${JSON.stringify(siteFor).replace(/</g, '\\u003c')};
  document.getElementById('language').addEventListener('change', (e) => {
    const site = siteFor[e.target.value];
    if (site) document.getElementById('amazonPage').value = site;
  });
  document.querySelector('form').addEventListener('submit', (e) => {
    const button = e.target.querySelector('button');
    button.disabled = true;
    button.textContent = 'Starting Amazon sign-in…';
  });
</script>
</body>
</html>
`;
}

/**
 * Reads the submitted form. Throws with a message for the page if a value is
 * missing or not a valid language / Amazon site.
 */
export function parseChoice(body) {
  const form = new URLSearchParams(body);
  const language = form.get('language');
  const amazonPage = form.get('amazonPage');
  if (!language || !amazonPage) {
    throw new Error('Choose a language and an Amazon site.');
  }
  return {
    language: normalizeLanguage(language),
    amazonPage: normalizeAmazonPage(amazonPage),
  };
}
