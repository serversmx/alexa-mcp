import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLanguage,
  normalizeAmazonPage,
  resolveLanguage,
  resolveAmazonPage,
  languageOptions,
} from '../src/locale.js';

test('normalizeLanguage accepts dash, underscore and any case', () => {
  assert.equal(normalizeLanguage('es-MX'), 'es-MX');
  assert.equal(normalizeLanguage('es_mx'), 'es-MX');
  assert.equal(normalizeLanguage(' EN-gb '), 'en-GB');
});

test('normalizeLanguage rejects values that are not language-REGION', () => {
  for (const bad of ['', 'english', 'en', 'en-USA', 'en-US; x', '../etc']) {
    assert.throws(() => normalizeLanguage(bad), /Invalid language/);
  }
});

test('resolveLanguage: env wins, then saved, then es-MX', () => {
  assert.equal(resolveLanguage({ ALEXA_MCP_LANGUAGE: 'de-DE' }, 'es-MX'), 'de-DE');
  assert.equal(resolveLanguage({}, 'en-US'), 'en-US');
  assert.equal(resolveLanguage({}, undefined), 'es-MX');
});

test('resolveAmazonPage: env wins, then saved, then amazon.com', () => {
  assert.equal(resolveAmazonPage({ ALEXA_MCP_AMAZON_PAGE: 'Amazon.com.mx' }), 'amazon.com.mx');
  assert.equal(resolveAmazonPage({}, 'amazon.de'), 'amazon.de');
  assert.equal(resolveAmazonPage({}), 'amazon.com');
  assert.throws(() => normalizeAmazonPage('evil.example.com'), /Invalid Amazon site/);
});

test('languageOptions gives both forms alexa-remote2 needs', () => {
  assert.deepEqual(languageOptions('es-MX'), {
    acceptLanguage: 'es-MX',
    amazonPageProxyLanguage: 'es_MX',
  });
});
