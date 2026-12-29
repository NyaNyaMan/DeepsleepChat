import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 让 Node 24 原生 TS 执行器支持项目里的 NodeNext `.js` -> `.ts`/`.tsx` 相对导入
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      specifier.endsWith('.js') &&
      context.parentURL
    ) {
      const base = new URL(specifier, context.parentURL)
      const basePath = fileURLToPath(base)
      for (const ext of ['.ts', '.tsx']) {
        const candidate = basePath.slice(0, -3) + ext
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true }
        }
      }
    }
    return nextResolve(specifier, context)
  },
})
