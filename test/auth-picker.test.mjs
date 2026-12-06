import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderPickerPage, parseChoice, LANGUAGES, AMAZON_SITES } from '../src/auth-picker.js';
import { normalizeLanguage, normalizeAmazonPage } from '../src/locale.js';

test('every listed language and site is valid', () => {
  for (const l of LANGUAGES) {
    assert.equal(normalizeLanguage(l.code), l.code);
    assert.ok(AMAZON_SITES.includes(l.site), `${l.code} suggests unknown site ${l.site}`);
  }
  for (const s of AMAZON_SITES) assert.equal(normalizeAmazonPage(s), s);
});

test('picker pre-selects the given language and site', () => {
  const html = renderPickerPage({ language: 'es-MX', amazonPage: 'amazon.com' });
  assert.match(html, /<option value="es-MX" selected>/);
  assert.match(html, /<option value="amazon.com" selected>/);
  assert.doesNotMatch(html, /<option value="en-US" selected>/);
});

test('a language from the environment that is not listed stays selectable', () => {
  const html = renderPickerPage({ language: 'nl-NL', amazonPage: 'amazon.nl' });
  assert.match(html, /<option value="nl-NL" selected>/);
  assert.match(html, /<option value="amazon.nl" selected>/);
});

test('error text is escaped', () => {
  const html = renderPickerPage({ language: 'es-MX', amazonPage: 'amazon.com', error: '<script>x</script>' });
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
});

test('parseChoice normalizes a valid form', () => {
  assert.deepEqual(parseChoice('language=en_us&amazonPage=Amazon.co.uk'), {
    language: 'en-US',
    amazonPage: 'amazon.co.uk',
  });
});

test('parseChoice rejects missing or invalid values', () => {
  assert.throws(() => parseChoice(''), /Choose a language/);
  assert.throws(() => parseChoice('language=en-US'), /Choose a language/);
  assert.throws(() => parseChoice('language=english&amazonPage=amazon.com'), /Invalid language/);
  assert.throws(() => parseChoice('language=en-US&amazonPage=evil.example'), /Invalid Amazon site/);
});
