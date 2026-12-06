/**
 * Language and Amazon marketplace settings, shared by auth.js and alexa-client.js.
 *
 * ALEXA_MCP_LANGUAGE     locale for the Amazon login page and Alexa's replies,
 *                        e.g. en-US, es-MX, de-DE, en-GB. Default: es-MX.
 * ALEXA_MCP_AMAZON_PAGE  Amazon site of the account, e.g. amazon.com,
 *                        amazon.com.mx, amazon.de. Default: amazon.com.
 */

export const DEFAULT_LANGUAGE = 'es-MX';
export const DEFAULT_AMAZON_PAGE = 'amazon.com';

const LANGUAGE_PATTERN = /^([a-z]{2,3})[-_]([a-z]{2})$/i;
const AMAZON_PAGE_PATTERN = /^amazon\.[a-z.]{2,10}$/i;

/**
 * Normalizes a locale such as "es_mx" or "ES-MX" to "es-MX".
 * Throws on anything that is not language-REGION.
 */
export function normalizeLanguage(value) {
  const match = LANGUAGE_PATTERN.exec(String(value).trim());
  if (!match) {
    throw new Error(
      `Invalid language "${value}". Use language-REGION, for example en-US, es-MX or de-DE.`
    );
  }
  return `${match[1].toLowerCase()}-${match[2].toUpperCase()}`;
}

export function normalizeAmazonPage(value) {
  const page = String(value).trim().toLowerCase();
  if (!AMAZON_PAGE_PATTERN.test(page)) {
    throw new Error(
      `Invalid Amazon site "${value}". Use for example amazon.com, amazon.com.mx or amazon.de.`
    );
  }
  return page;
}

/**
 * Picks the language: the environment variable wins, then the one saved in
 * auth.json at login, then the default.
 */
export function resolveLanguage(env = process.env, saved) {
  const chosen = env.ALEXA_MCP_LANGUAGE || saved || DEFAULT_LANGUAGE;
  return normalizeLanguage(chosen);
}

export function resolveAmazonPage(env = process.env, saved) {
  const chosen = env.ALEXA_MCP_AMAZON_PAGE || saved || DEFAULT_AMAZON_PAGE;
  return normalizeAmazonPage(chosen);
}

/** The two options alexa-remote2 takes: "es-MX" for HTTP, "es_MX" for the login proxy. */
export function languageOptions(language) {
  return {
    acceptLanguage: language,
    amazonPageProxyLanguage: language.replace('-', '_'),
  };
}
