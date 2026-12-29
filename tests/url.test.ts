import assert from 'node:assert/strict'
import test from 'node:test'
import { isSafeImageUrl, sanitizeExternalUrl } from '../src/utils/url.js'

test('sanitizeExternalUrl allows http/https and rejects dangerous schemes', () => {
  assert.equal(sanitizeExternalUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1')
  assert.equal(sanitizeExternalUrl('http://example.com'), 'http://example.com/')
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), undefined)
  assert.equal(sanitizeExternalUrl('JAVASCRIPT:alert(1)'), undefined)
  assert.equal(sanitizeExternalUrl('intent://evil#Intent;end'), undefined)
  assert.equal(sanitizeExternalUrl('file:///etc/passwd'), undefined)
  assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), undefined)
  assert.equal(sanitizeExternalUrl('mailto:user@example.com'), undefined)
  assert.equal(sanitizeExternalUrl('mailto:user@example.com', { allowMailto: true }), 'mailto:user@example.com')
  assert.equal(sanitizeExternalUrl('example.com/path', { addHttps: true }), 'https://example.com/path')
})

test('isSafeImageUrl blocks SVG data URLs and javascript schemes', () => {
  assert.equal(isSafeImageUrl('https://cdn.example.com/a.png'), true)
  assert.equal(isSafeImageUrl('blob:https://appassets.local/123'), true)
  assert.equal(isSafeImageUrl('data:image/png;base64,iVBORw0KGgo='), true)
  assert.equal(isSafeImageUrl('data:image/jpeg;base64,/9j/4AAQ='), true)
  assert.equal(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false)
  assert.equal(isSafeImageUrl('javascript:alert(1)'), false)
  assert.equal(isSafeImageUrl(''), false)
})
