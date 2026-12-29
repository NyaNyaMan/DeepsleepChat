import assert from 'node:assert/strict'
import test from 'node:test'
import { readServerSentEvents, ServerSentEventDecoder } from '../src/services/api/sse.js'

test('ServerSentEventDecoder handles CRLF, multiline data, and comments', () => {
  const decoder = new ServerSentEventDecoder()
  const events = [
    ...decoder.push(': keep-alive\r\nevent: delta\r\ndata: hello\r'),
    ...decoder.push('\ndata: world\r\n\r\n'),
    ...decoder.end(),
  ]
  assert.equal(events.length, 1)
  assert.equal(events[0].event, 'delta')
  assert.equal(events[0].data, 'hello\nworld')
})

test('readServerSentEvents throws AbortError when signal aborts mid-stream', async () => {
  const controller = new AbortController()
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(encoder.encode('data: first\n\n'))
    },
  })

  const received: string[] = []
  await assert.rejects(async () => {
    for await (const ev of readServerSentEvents(stream, controller.signal)) {
      received.push(ev.data)
      controller.abort(new DOMException('stopped', 'AbortError'))
    }
  }, /AbortError|stopped/)
  assert.deepEqual(received, ['first'])
})
