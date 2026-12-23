import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSafePublicUrl, extractPageMeta } from '../functions/lib/meta.ts'

test('isSafePublicUrl accepts public http/https URLs', () => {
  assert.ok(isSafePublicUrl('https://cn.vuejs.org/guide/'))
  assert.ok(isSafePublicUrl('http://example.com'))
})

test('isSafePublicUrl blocks SSRF targets (loopback, private IPv4, metadata, IPv6, non-http)', () => {
  const blocked = [
    'http://127.0.0.1:8788/api/auth/me',
    'http://localhost:3000/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/admin',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://[::1]/',
    'http://2130706433/',
    'http://metadata.google.internal/',
    'http://service.local/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:pass@example.com/'
  ]
  for (const url of blocked) {
    assert.equal(isSafePublicUrl(url), null, `should block ${url}`)
  }
})

test('extractPageMeta extracts decoded title and prefers svg/png icons', () => {
  const html = `
    <html><head>
      <title>  Vue.js &amp; Vite &quot;Guide&quot;  </title>
      <link rel="shortcut icon" href="/favicon.ico">
      <link rel="icon" type="image/svg+xml" href="/assets/logo.svg">
    </head></html>
  `
  const meta = extractPageMeta(html, 'https://cn.vuejs.org/guide/')
  assert.equal(meta.title, 'Vue.js & Vite "Guide"')
  assert.equal(meta.icon, 'https://cn.vuejs.org/assets/logo.svg')
})

test('extractPageMeta falls back to /favicon.ico and ignores unsafe icon links', () => {
  const html = `
    <html><head>
      <title>Safe Site</title>
      <link rel="icon" href="http://127.0.0.1/secret.svg">
    </head></html>
  `
  const meta = extractPageMeta(html, 'https://example.org/docs/page')
  assert.equal(meta.title, 'Safe Site')
  assert.equal(meta.icon, 'https://example.org/favicon.ico')
})
