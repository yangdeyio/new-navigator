import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isValidHref, validateBookmark, MAX_CATEGORY_LENGTH, MAX_VALUE_LENGTH } from '../functions/lib/bookmarks.ts'

test('isValidHref accepts valid http/https URLs and rejects malformed or unsafe ones', () => {
  assert.equal(isValidHref('https://cn.vuejs.org/guide/'), true)
  assert.equal(isValidHref('http://example.com:8080/a?b=1#c'), true)

  assert.equal(isValidHref('javascript:alert(1)'), false)
  assert.equal(isValidHref('data:text/html,hi'), false)
  assert.equal(isValidHref('https://example.com/with space'), false)
  assert.equal(isValidHref('http://'), false)
  assert.equal(isValidHref(`https://example.com/${'a'.repeat(2050)}`), false)
})

test('validateBookmark enforces category, href, and value bounds', () => {
  assert.equal(validateBookmark({ category: 'document', href: 'https://a.com', value: 'A' }), null)
  assert.ok(validateBookmark({ category: '', href: 'https://a.com', value: 'A' }))
  assert.ok(validateBookmark({ category: 'c'.repeat(MAX_CATEGORY_LENGTH + 1), href: 'https://a.com', value: 'A' }))
  assert.ok(validateBookmark({ category: 'doc', href: 'ftp://a.com', value: 'A' }))
  assert.ok(validateBookmark({ category: 'doc', href: 'https://a.com', value: '' }))
  assert.ok(validateBookmark({ category: 'doc', href: 'https://a.com', value: 'v'.repeat(MAX_VALUE_LENGTH + 1) }))
})
