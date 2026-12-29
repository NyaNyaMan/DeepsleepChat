/**
 * 统一的 HTTP 出口（含文本、multipart、二进制、远程文件下载与 SSE 流式）。
 *
 * 安卓容器里通过 window.AndroidHost 走原生请求，绕开 WebView 的同源策略——
 * 第三方对话中转站、生图接口、CDN 图片与模型列表均不受 CORS 限制，并完整支持 AbortSignal 主动取消。
 * 浏览器里自动退回标准 fetch。
 */

type AndroidHostHttp = {
  httpRequestAsync?: (
    id: string,
    method: string,
    url: string,
    headersJson: string,
    body: string
  ) => void
  /** multipart/form-data：图片编辑类接口只能这样传二进制参考图 */
  httpMultipartAsync?: (id: string, url: string, headersJson: string, partsJson: string) => void
  /** 获取远程二进制资源（如第三方 CDN 图片） */
  httpBinaryAsync?: (id: string, url: string, headersJson: string) => void
  /** 直接把远程文件下载保存到系统「下载」目录 */
  saveRemoteFileAsync?: (id: string, url: string, name: string, headersJson: string) => void
  /** 原生流式请求（SSE），分片通过 window.__hostStreamEvent 回传 */
  httpStreamStart?: (
    id: string,
    method: string,
    url: string,
    headersJson: string,
    body: string
  ) => void
  /** 主动取消正在进行的原生请求 */
  httpAbort?: (id: string) => void
}

type BridgeResult = {
  status?: number
  body?: string
  contentType?: string
  base64?: string
  error?: string
}

export type HttpTextResult = { ok: boolean; status: number; text: string }

export type HttpTextInit = {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
}

export type HttpStreamResult = {
  ok: boolean
  status: number
  contentType: string
  stream: ReadableStream<Uint8Array> | null
  /** 非流式或错误响应时一次性读取完整文本 */
  readText: () => Promise<string>
}

const getHost = () => (window as unknown as { AndroidHost?: AndroidHostHttp }).AndroidHost

/** 生图可能排队几十秒，给足时间 */
const TIMEOUT_MS = 180_000
/** 每次页面加载生成随机前缀，避免重载后残留原生回调与新请求 ID 冲突 */
const PAGE_NONCE = Math.random().toString(36).slice(2, 8)

let seq = 0
const nextId = (prefix: string) => `${prefix}-${PAGE_NONCE}-${++seq}`

const pending = new Map<string, (result: BridgeResult) => void>()

type StreamHandler = {
  onOpen: (meta: { status: number; contentType: string }) => void
  onChunk: (text: string) => void
  onEnd: () => void
  onError: (message: string) => void
}
const pendingStreams = new Map<string, StreamHandler>()

const ensureReceiver = () => {
  if (!window.__hostHttpResult) {
    window.__hostHttpResult = (id: string, raw: string) => {
      const settle = pending.get(id)
      if (!settle) {
        return
      }
      pending.delete(id)
      try {
        settle(JSON.parse(raw) as BridgeResult)
      } catch {
        settle({ status: 0, error: 'invalid bridge response' })
      }
    }
  }
  if (!window.__hostStreamEvent) {
    window.__hostStreamEvent = (id: string, type: string, data: string) => {
      const handler = pendingStreams.get(id)
      if (!handler) {
        return
      }
      if (type === 'open') {
        try {
          const meta = JSON.parse(data) as { status?: number; contentType?: string }
          handler.onOpen({ status: meta.status ?? 0, contentType: meta.contentType ?? '' })
        } catch {
          handler.onError('invalid stream open metadata')
          pendingStreams.delete(id)
        }
      } else if (type === 'chunk') {
        handler.onChunk(data)
      } else if (type === 'end') {
        pendingStreams.delete(id)
        handler.onEnd()
      } else if (type === 'error') {
        pendingStreams.delete(id)
        handler.onError(data || 'stream error')
      }
    }
  }
}

const toAbortError = (signal: AbortSignal): Error => {
  if (signal.reason instanceof Error) {
    return signal.reason
  }
  return new DOMException('The operation was aborted.', 'AbortError')
}

/** 走原生桥：注册回调、超时兜底，并完整接入 AbortSignal 取消 */
const callBridgeRaw = (
  prefix: string,
  dispatch: (id: string) => void,
  signal?: AbortSignal
): Promise<BridgeResult> =>
  new Promise<BridgeResult>((resolve, reject) => {
    if (signal?.aborted) {
      reject(toAbortError(signal))
      return
    }
    ensureReceiver()
    const id = nextId(prefix)
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      if (pending.delete(id)) {
        cleanup()
        getHost()?.httpAbort?.(id)
        reject(toAbortError(signal as AbortSignal))
      }
    }
    const timer = setTimeout(() => {
      if (pending.delete(id)) {
        cleanup()
        getHost()?.httpAbort?.(id)
        reject(new TypeError('request timeout'))
      }
    }, TIMEOUT_MS)
    signal?.addEventListener('abort', onAbort, { once: true })
    pending.set(id, (result) => {
      cleanup()
      resolve(result)
    })
    dispatch(id)
  })

const toTextResult = (result: BridgeResult): HttpTextResult => {
  if (result.error) {
    throw new TypeError(result.error)
  }
  const status = result.status ?? 0
  return { ok: status >= 200 && status < 300, status, text: result.body ?? '' }
}

export const httpText = async (url: string, init: HttpTextInit = {}): Promise<HttpTextResult> => {
  const method = (init.method ?? 'GET').toUpperCase()
  const host = getHost()
  const send = host?.httpRequestAsync
  if (send) {
    const result = await callBridgeRaw(
      'http',
      (id) => send.call(host, id, method, url, JSON.stringify(init.headers ?? {}), init.body ?? ''),
      init.signal
    )
    return toTextResult(result)
  }

  const response = await fetch(url, {
    method,
    headers: init.headers,
    body: init.body,
    signal: init.signal,
  })
  return { ok: response.ok, status: response.status, text: await response.text() }
}

/**
 * 拉取远程二进制资源（如第三方 CDN 图片）：
 * 安卓端走原生 httpBinaryAsync 绕开 CORS，浏览器端走普通 fetch。
 */
export const httpBinary = async (
  url: string,
  init: { headers?: Record<string, string>; signal?: AbortSignal } = {}
): Promise<Blob | null> => {
  const host = getHost()
  const send = host?.httpBinaryAsync
  if (send) {
    const result = await callBridgeRaw(
      'bin',
      (id) => send.call(host, id, url, JSON.stringify(init.headers ?? {})),
      init.signal
    )
    if (result.error) {
      throw new TypeError(result.error)
    }
    const status = result.status ?? 0
    if (status < 200 || status >= 300 || !result.base64) {
      return null
    }
    return base64ToBlob(result.base64, result.contentType || 'application/octet-stream')
  }

  const response = await fetch(url, { headers: init.headers, signal: init.signal })
  return response.ok ? await response.blob() : null
}

/** 安卓容器直接由原生下载远程文件并落盘到系统「下载」目录 */
export const saveRemoteFileNative = async (
  url: string,
  name: string,
  headers: Record<string, string> = {}
): Promise<string | null> => {
  const host = getHost()
  const send = host?.saveRemoteFileAsync
  if (!send) {
    return null
  }
  const result = await callBridgeRaw('save', (id) =>
    send.call(host, id, url, name, JSON.stringify(headers))
  )
  if (result.error || (result.status ?? 0) < 200 || (result.status ?? 0) >= 300) {
    return null
  }
  return result.body ?? null
}

/**
 * 流式 HTTP（SSE）：安卓容器优先走原生 httpStreamStart（绕开 CORS 并支持 AbortSignal），
 * 浏览器或不支持原生流的旧外壳自动回落到标准 fetch。
 */
export const httpStream = async (url: string, init: HttpTextInit = {}): Promise<HttpStreamResult> => {
  const method = (init.method ?? 'POST').toUpperCase()
  const host = getHost()
  const startStream = host?.httpStreamStart
  if (startStream) {
    if (init.signal?.aborted) {
      throw toAbortError(init.signal)
    }
    ensureReceiver()
    const id = nextId('sse')
    const encoder = new TextEncoder()

    return await new Promise<HttpStreamResult>((resolve, reject) => {
      let opened = false
      let closed = false
      let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null
      const bufferedChunks: Uint8Array[] = []
      let endedBeforePull = false
      let errorBeforePull: Error | null = null

      const abortStream = () => {
        if (closed) {
          return
        }
        closed = true
        pendingStreams.delete(id)
        host.httpAbort?.(id)
        const err = toAbortError(init.signal as AbortSignal)
        if (!opened) {
          reject(err)
        } else {
          try {
            controllerRef?.error(err)
          } catch {
            // 流已关闭时忽略
          }
        }
      }
      init.signal?.addEventListener('abort', abortStream, { once: true })

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controllerRef = controller
          for (const chunk of bufferedChunks.splice(0)) {
            controller.enqueue(chunk)
          }
          if (errorBeforePull) {
            controller.error(errorBeforePull)
          } else if (endedBeforePull) {
            controller.close()
          }
        },
        cancel() {
          if (!closed) {
            closed = true
            pendingStreams.delete(id)
            init.signal?.removeEventListener('abort', abortStream)
            host.httpAbort?.(id)
          }
        },
      })

      const readAll = async (): Promise<string> => {
        const reader = stream.getReader()
        const decoder = new TextDecoder()
        let out = ''
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) {
              out += decoder.decode()
              return out
            }
            out += decoder.decode(value, { stream: true })
          }
        } finally {
          reader.releaseLock()
        }
      }

      pendingStreams.set(id, {
        onOpen: ({ status, contentType }) => {
          if (closed) {
            return
          }
          opened = true
          resolve({
            ok: status >= 200 && status < 300,
            status,
            contentType,
            stream,
            readText: readAll,
          })
        },
        onChunk: (text) => {
          if (closed) {
            return
          }
          const bytes = encoder.encode(text)
          if (controllerRef) {
            try {
              controllerRef.enqueue(bytes)
            } catch {
              // ignore
            }
          } else {
            bufferedChunks.push(bytes)
          }
        },
        onEnd: () => {
          if (closed) {
            return
          }
          closed = true
          init.signal?.removeEventListener('abort', abortStream)
          if (controllerRef) {
            try {
              controllerRef.close()
            } catch {
              // ignore
            }
          } else {
            endedBeforePull = true
          }
        },
        onError: (message) => {
          if (closed) {
            return
          }
          closed = true
          init.signal?.removeEventListener('abort', abortStream)
          const err = new TypeError(message)
          if (!opened) {
            reject(err)
          } else if (controllerRef) {
            try {
              controllerRef.error(err)
            } catch {
              // ignore
            }
          } else {
            errorBeforePull = err
          }
        },
      })

      startStream.call(host, id, method, url, JSON.stringify(init.headers ?? {}), init.body ?? '')
    })
  }

  const response = await fetch(url, {
    method,
    headers: init.headers,
    body: init.body,
    signal: init.signal,
  })
  return {
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get('Content-Type') ?? '',
    stream: response.body,
    readText: () => response.text().catch(() => ''),
  }
}

/** 从接口返回里尽量抠出可读的错误信息 */
export const readErrorMessage = (text: string, fallback: string): string => {
  try {
    const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
    if (typeof body.error === 'string') {
      return body.error
    }
    if (body.error?.message) {
      return body.error.message
    }
    if (typeof body.message === 'string') {
      return body.message
    }
  } catch {
    // 非 JSON 直接返回原文
  }
  return text.trim() || fallback
}

declare global {
  interface Window {
    __hostHttpResult?: (id: string, raw: string) => void
    __hostStreamEvent?: (id: string, type: string, data: string) => void
  }
}

export type MultipartFile = {
  /** 表单字段名，如 image / image[] */
  field: string
  name: string
  mime: string
  /** 不含 data: 前缀的 base64 */
  base64: string
}

export type MultipartInit = {
  fields: Record<string, string>
  files: MultipartFile[]
  headers?: Record<string, string>
  signal?: AbortSignal
}

export const base64ToBlob = (base64: string, mime: string): Blob => {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mime })
}

/**
 * multipart/form-data 请求。容器里由原生流式拼包（避开 CORS 且二进制不经 UTF-8 损坏），
 * 浏览器里用 FormData 直接提交。
 */
export const httpMultipart = async (url: string, init: MultipartInit): Promise<HttpTextResult> => {
  const host = getHost()
  const send = host?.httpMultipartAsync
  if (send) {
    const parts = JSON.stringify({ fields: init.fields, files: init.files })
    const result = await callBridgeRaw(
      'mp',
      (id) => send.call(host, id, url, JSON.stringify(init.headers ?? {}), parts),
      init.signal
    )
    return toTextResult(result)
  }

  const form = new FormData()
  for (const [key, value] of Object.entries(init.fields)) {
    form.append(key, value)
  }
  for (const file of init.files) {
    form.append(file.field, base64ToBlob(file.base64, file.mime), file.name)
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: init.headers,
    body: form,
    signal: init.signal,
  })
  return { ok: response.ok, status: response.status, text: await response.text() }
}

/** 把 data URL 拆成 mime + base64，非 data URL 返回 null */
export const splitDataUrl = (src: string): { mime: string; base64: string; ext: string } | null => {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(src)
  if (!match) {
    return null
  }
  const mime = match[1] || 'image/png'
  const ext = mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
  if (match[2]) {
    return { mime, base64: match[3], ext }
  }
  return null
}
