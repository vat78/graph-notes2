import assert from 'node:assert/strict';
import { test } from 'node:test';
import { httpLinks } from '../src/http-links.ts';

test('HTTP links preserve URLs, Unicode, query strings and balanced brackets', () => {
  const urls = [
    'http://localhost:3000/path?q=one&other=two#part',
    'https://пример.рф/путь',
    'HTTPS://example.test/Article_(detail)',
    'https://example.test/a[1]',
  ];
  const text = `До ${urls.join('\n')} после`;
  const links = httpLinks(text);
  assert.deepEqual(
    links.map((link) => link.url),
    urls,
  );
  for (const link of links) assert.equal(text.slice(link.start, link.end), link.url);
});

test('HTTP links exclude surrounding punctuation and reject incomplete or other schemes', () => {
  const text = '(https://example.test/a_(b)). «http://example.test/x», [https://example.test/y].';
  assert.deepEqual(
    httpLinks(text).map((link) => link.url),
    ['https://example.test/a_(b)', 'http://example.test/x', 'https://example.test/y'],
  );
  assert.deepEqual(
    httpLinks(
      'http:// https:// ftp://example.test javascript:alert(1) www.example.test xhttps://example.test https://[bad]',
    ),
    [],
  );
  assert.deepEqual(
    httpLinks('<script>alert("x")</script> https://example.test/"onclick="bad').map(
      (link) => link.url,
    ),
    ['https://example.test/'],
  );
});
