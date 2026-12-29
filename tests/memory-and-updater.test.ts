import assert from 'node:assert/strict'
import test from 'node:test'

// 轻量浏览器全局 shim，供依赖 window/localStorage 的纯逻辑函数在 Node 下单测
const storage = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  },
})

const { isNewerTag } = await import('../src/services/updater.js')
const { mergeMemories, parseMemoryList } = await import('../src/services/memory.js')

test('isNewerTag compares SemVer releases and pre-releases accurately', () => {
  assert.equal(isNewerTag('v1.6.0', '1.5.1'), true)
  assert.equal(isNewerTag('v1.5.1', '1.5.1'), false)
  assert.equal(isNewerTag('v1.5.1-beta.1', '1.5.1'), false)
  assert.equal(isNewerTag('v1.5.1', '1.5.1-beta.1'), true)
  assert.equal(isNewerTag('v1.5.2-rc.1', '1.5.1'), true)
})

test('parseMemoryList accepts valid JSON arrays and rejects prose/refusals', () => {
  assert.deepEqual(parseMemoryList('["用户喜欢 TypeScript", "用户常驻北京"]'), [
    '用户喜欢 TypeScript',
    '用户常驻北京',
  ])
  assert.deepEqual(parseMemoryList('```json\n["The user prefers concise answers"]\n```'), [
    'The user prefers concise answers',
  ])
  assert.deepEqual(parseMemoryList('没有新的长期记忆可以提取。'), [])
  assert.deepEqual(parseMemoryList('No new long-term facts found.\n- nothing to add'), [])
})

test('mergeMemories deduplicates by normalized punctuation and caps length', () => {
  const first = mergeMemories([], ['用户喜欢喝咖啡', '用户喜欢喝咖啡。'])
  assert.equal(first.length, 1)
  const many = mergeMemories(
    first,
    Array.from({ length: 70 }, (_, i) => `事实条目编号 ${i}`)
  )
  assert.equal(many.length, 60)
})
