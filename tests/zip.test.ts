import assert from 'node:assert/strict'
import test from 'node:test'
import { ArchiveError, isZipFile, readArchive, readEntry } from '../src/services/chat/history/zipReader.js'
import { writeArchive } from '../src/services/chat/history/zipWriter.js'

test('writeArchive + readArchive round-trips UTF-8 paths and JSON payloads', async () => {
  const payload = new Blob([JSON.stringify({ ok: true, text: '你好世界' })], {
    type: 'application/json',
  })
  const blob = await writeArchive([
    { name: 'manifest.json', blob: payload },
    { name: 'chat_sessions/测试.json', blob: payload },
  ])
  const file = new File([blob], 'history.zip', { type: 'application/zip' })
  assert.equal(await isZipFile(file), true)

  const out: Record<string, string> = {}
  for await (const entry of readArchive(file)) {
    out[entry.path] = await (await readEntry(entry)).text()
  }
  assert.deepEqual(Object.keys(out), ['manifest.json', 'chat_sessions/测试.json'])
  assert.equal(JSON.parse(out['manifest.json']).text, '你好世界')
})

test('zipReader rejects truncated or malformed zip entries', async () => {
  const bad = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])], 'bad.zip')
  await assert.rejects(async () => {
    for await (const entry of readArchive(bad)) {
      await readEntry(entry)
    }
  }, ArchiveError)
})
