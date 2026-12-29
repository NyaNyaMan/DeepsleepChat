import { translate, type TranslationMessage } from '../../i18n/index.js'
import { httpStream, httpText, readErrorMessage } from '../nativeHttp.js'
import { useSettings, type ChatParams } from '../settings.js'
import { readMessageEvent } from './parseEvent.js'
import { resolveEndpoint, type ResolvedEndpoint } from './providers.js'
import { readServerSentEvents } from './sse.js'
import type {
  ApiErrorBody,
  CreateMessageRequest,
  FileObject,
  FilePurpose,
  MessageParam,
  MessageStreamEvent,
  StopReason,
} from './types.js'

/** 主模型的自定义参数：协议里的字段名不同，这里统一映射 */
const chatParamBody = (params: ChatParams): Record<string, number> => ({
  ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
  ...(params.topP !== undefined ? { top_p: params.topP } : {}),
  ...(params.maxTokens !== undefined ? { max_tokens: params.maxTokens } : {}),
})

/** 引用 Files API 上传的图片、调用 Anthropic 兼容 Files API 时必须携带 */
const FILES_BETA = 'files-api-2025-04-14'
/** 标准 Anthropic 网关必需的版本头，DeepSeek Anthropic 兼容端亦接受 */
const ANTHROPIC_VERSION = '2023-06-01'

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 message_stop 之前结束 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const errorFromText = (
  text: string,
  status: number,
  kind: 'http' | 'protocol' = 'http',
  fallback = ''
): ApiError => {
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    } else {
      message = readErrorMessage(text, fallback || `HTTP ${status}`)
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, status)
}

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  return errorFromText(text, response.status, kind, fallback)
}

export const request = async (url: string, init: RequestInit): Promise<Response> => {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

const anthropicHeaders = (apiKey: string, beta: boolean): Record<string, string> => ({
  // DeepSeek 兼容接口的鉴权方式，也可使用 Authorization: Bearer。
  'x-api-key': apiKey,
  'anthropic-version': ANTHROPIC_VERSION,
  // Files API 和通过 file_id 引用图片时必传；纯文本聊天无需携带。
  ...(beta ? { 'anthropic-beta': FILES_BETA } : {}),
})

/** 用 GET /models 校验 API Key（不产生费用）；安卓端走原生桥避开 CORS */
export const verifyApiKey = async (apiKey: string, signal?: AbortSignal): Promise<void> => {
  const { modelsUrl } = resolveEndpoint()
  if (!modelsUrl) {
    return
  }
  let response
  try {
    response = await httpText(modelsUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    })
  } catch (error) {
    if (signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw errorFromText(response.text, response.status, 'http', `HTTP ${response.status}`)
  }
}

/**
 * POST {filesBase} 上传附件（不设过期时间，会话里的历史附件一直可用）。
 * purpose 为 null 时不传该字段（图片）；purpose 必须排在 file 之前。
 */
export const uploadFile = async (
  apiKey: string,
  file: File,
  purpose: FilePurpose | null,
  signal?: AbortSignal
): Promise<FileObject> => {
  const { filesBase } = resolveEndpoint()
  if (!filesBase) {
    throw new ApiError('http', { key: 'apiFilesUnsupported' })
  }
  const form = new FormData()
  if (purpose) {
    form.append('purpose', purpose)
  }
  form.append('file', file)
  const response = await request(filesBase, {
    method: 'POST',
    headers: anthropicHeaders(apiKey, true),
    body: form,
    signal,
  })
  return (await response.json()) as FileObject
}

/** DELETE {filesBase}/{file_id} */
export const deleteFile = async (apiKey: string, fileId: string): Promise<void> => {
  const { filesBase } = resolveEndpoint()
  if (!filesBase) {
    return
  }
  await request(`${filesBase}/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: anthropicHeaders(apiKey, true),
  })
}

const hasFile = (body: CreateMessageRequest) =>
  body.messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some((block) => block.type === 'image' || block.type === 'document')
  )

/**
 * 对话流式接口：按当前接口配置分发到 Anthropic 兼容或 OpenAI 兼容实现。
 * 安卓端走原生 SSE 代理避开 CORS；浏览器端走 fetch。
 */
export async function* streamMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal
): AsyncGenerator<MessageStreamEvent> {
  const endpoint = resolveEndpoint()
  if (endpoint.protocol === 'openai') {
    yield* streamOpenAiCompatible(apiKey, body, signal, endpoint)
    return
  }
  yield* streamAnthropicCompatible(apiKey, body, signal, endpoint)
}

/** 非官方 Anthropic 网关过滤 DeepSeek 专有字段（latest_reminder / safety_check / deepseek 工具等） */
const buildAnthropicPayload = (body: CreateMessageRequest, endpoint: ResolvedEndpoint) => {
  const params = chatParamBody(useSettings.getState().chatParams)
  if (endpoint.filesBase !== null) {
    return {
      ...body,
      model: endpoint.model,
      stream: true,
      ...params,
    }
  }
  const messages = body.messages.filter((message) => message.role !== 'latest_reminder')
  return {
    model: endpoint.model,
    system: body.system,
    messages,
    max_tokens: params.max_tokens ?? 4096,
    stream: true,
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
    ...(params.top_p !== undefined ? { top_p: params.top_p } : {}),
  }
}

/** DeepSeek / Anthropic 兼容流式接口 */
async function* streamAnthropicCompatible(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  endpoint: ResolvedEndpoint
): AsyncGenerator<MessageStreamEvent> {
  let response
  try {
    response = await httpStream(endpoint.chatUrl, {
      method: 'POST',
      headers: {
        ...anthropicHeaders(apiKey, endpoint.filesBase !== null && hasFile(body)),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(buildAnthropicPayload(body, endpoint)),
      signal,
    })
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw errorFromText(await response.readText(), response.status, 'http', `HTTP ${response.status}`)
  }
  if (!response.stream || !response.contentType.toLowerCase().includes('text/event-stream')) {
    throw errorFromText(await response.readText(), response.status, 'protocol', '')
  }
  for await (const { event: eventName, data } of readServerSentEvents(response.stream, signal)) {
    let payload: unknown
    try {
      payload = JSON.parse(data)
    } catch {
      if (eventName !== 'error') {
        continue
      }
    }
    if (isErrorBody(payload)) {
      throw new ApiError('stream', payload.error.message)
    }
    if (eventName === 'error') {
      throw new ApiError('stream', data)
    }
    const event = readMessageEvent(payload)
    if (!event) {
      continue
    }
    yield event
    if (event.type === 'message_stop') {
      return
    }
  }
  // 服务端没有提供错误内容时保持为空，不推测断流原因。
  throw new ApiError('interrupted', '')
}

// ---------------------------------------------------------------- OpenAI 兼容

type OpenAiMessage = { role: 'system' | 'user' | 'assistant'; content: string }

type OpenAiStreamChunk = {
  choices?: {
    delta?: {
      content?: string | null
      reasoning_content?: string | null
      reasoning?: string | null
    }
    finish_reason?: string | null
  }[]
  error?: { message?: string }
}

const mapOpenAiFinishReason = (reason: string): StopReason => {
  switch (reason) {
    case 'length':
      return 'max_tokens'
    case 'content_filter':
      return 'refusal'
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    default:
      return 'end_turn'
  }
}

/**
 * Anthropic 风格的消息体转成 OpenAI chat/completions：
 * latest_reminder 这类扩展角色并进下一条用户消息；附件块在 OpenAI 协议下无法引用，直接略过。
 */
const toOpenAiMessages = (body: CreateMessageRequest): OpenAiMessage[] => {
  const messages: OpenAiMessage[] = []
  if (body.system) {
    messages.push({ role: 'system', content: body.system })
  }
  let reminder = ''
  for (const message of body.messages as MessageParam[]) {
    if (message.role === 'latest_reminder') {
      reminder = reminder ? `${reminder}\n${message.content}` : message.content
      continue
    }
    const text =
      typeof message.content === 'string'
        ? message.content
        : message.content
            .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
            .map((block) => block.text)
            .join('\n')
    if (!text.trim()) {
      continue
    }
    if (message.role === 'user' && reminder) {
      messages.push({ role: 'user', content: `${reminder}\n\n${text}` })
      reminder = ''
      continue
    }
    messages.push({ role: message.role, content: text })
  }
  return messages
}

/** 把 OpenAI 的增量流翻译成项目内部使用的事件序列 */
async function* streamOpenAiCompatible(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  endpoint: ResolvedEndpoint
): AsyncGenerator<MessageStreamEvent> {
  let response
  try {
    response = await httpStream(endpoint.chatUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages: toOpenAiMessages(body),
        stream: true,
        ...chatParamBody(useSettings.getState().chatParams),
      }),
      signal,
    })
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw errorFromText(await response.readText(), response.status, 'http', `HTTP ${response.status}`)
  }
  if (!response.stream || !response.contentType.toLowerCase().includes('text/event-stream')) {
    throw errorFromText(await response.readText(), response.status, 'protocol', '')
  }

  yield {
    type: 'message_start',
    message: {
      id: 'openai-stream',
      role: 'assistant',
      model: endpoint.model,
      content: [],
    },
  } as MessageStreamEvent

  const openBlocks = new Map<'thinking' | 'text', number>()
  const closedBlocks = new Set<number>()
  let nextIndex = 0
  let sawDone = false
  let finishReason: string | null = null

  const openBlock = (kind: 'thinking' | 'text'): number => {
    const existing = openBlocks.get(kind)
    if (existing !== undefined) {
      return existing
    }
    const index = nextIndex++
    openBlocks.set(kind, index)
    return index
  }

  for await (const { data } of readServerSentEvents(response.stream, signal)) {
    if (data === '[DONE]') {
      sawDone = true
      break
    }
    let payload: OpenAiStreamChunk
    try {
      payload = JSON.parse(data) as OpenAiStreamChunk
    } catch {
      continue
    }
    if (payload.error?.message) {
      throw new ApiError('stream', payload.error.message)
    }
    const choice = payload.choices?.[0]
    if (!choice) {
      continue
    }
    if (choice.finish_reason) {
      finishReason = choice.finish_reason
    }
    const delta = choice.delta
    if (!delta) {
      continue
    }
    const reasoning = delta.reasoning_content ?? delta.reasoning
    if (reasoning) {
      const fresh = !openBlocks.has('thinking')
      const index = openBlock('thinking')
      if (fresh) {
        yield {
          type: 'content_block_start',
          index,
          content_block: { type: 'thinking', thinking: '' },
        } as MessageStreamEvent
      }
      yield {
        type: 'content_block_delta',
        index,
        delta: { type: 'thinking_delta', thinking: reasoning },
      } as MessageStreamEvent
    }
    if (delta.content) {
      // 正文开始输出时立刻结束 thinking 块，确保「已思考 X 秒」不把正文耗时算进去
      const thinkingIndex = openBlocks.get('thinking')
      if (thinkingIndex !== undefined && !closedBlocks.has(thinkingIndex)) {
        closedBlocks.add(thinkingIndex)
        yield { type: 'content_block_stop', index: thinkingIndex } as MessageStreamEvent
      }
      const fresh = !openBlocks.has('text')
      const index = openBlock('text')
      if (fresh) {
        yield {
          type: 'content_block_start',
          index,
          content_block: { type: 'text', text: '' },
        } as MessageStreamEvent
      }
      yield {
        type: 'content_block_delta',
        index,
        delta: { type: 'text_delta', text: delta.content },
      } as MessageStreamEvent
    }
  }

  signal.throwIfAborted()

  for (const index of openBlocks.values()) {
    if (!closedBlocks.has(index)) {
      closedBlocks.add(index)
      yield { type: 'content_block_stop', index } as MessageStreamEvent
    }
  }

  // 既没有 [DONE] 也没有 finish_reason，说明连接中途意外断开
  if (!sawDone && !finishReason) {
    throw new ApiError('interrupted', '')
  }

  yield {
    type: 'message_delta',
    delta: {
      stop_reason: mapOpenAiFinishReason(finishReason ?? 'stop'),
    },
  } as MessageStreamEvent
  yield { type: 'message_stop' } as MessageStreamEvent
}

// ---------------------------------------------------------------- 非流式补全

/**
 * 一次性补全（不流式）：长期记忆抽取、生图提示词润色这类内部调用使用。
 * 安卓端走原生 httpText 避开 CORS，浏览器端走普通 fetch。
 */
export const completeText = async (
  apiKey: string,
  {
    system,
    prompt,
    maxTokens = 512,
    signal,
  }: { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal }
): Promise<string> => {
  const endpoint = resolveEndpoint()
  if (endpoint.protocol === 'anthropic') {
    let response
    try {
      response = await httpText(endpoint.chatUrl, {
        method: 'POST',
        headers: {
          ...anthropicHeaders(apiKey, false),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: endpoint.model,
          system,
          max_tokens: maxTokens,
          messages: [{ role: 'user', content: prompt }],
        }),
        signal,
      })
    } catch (error) {
      if (signal?.aborted) {
        throw error
      }
      throw new ApiError('network', error instanceof Error ? error.message : String(error))
    }
    if (!response.ok) {
      throw errorFromText(response.text, response.status, 'http', `HTTP ${response.status}`)
    }
    const body = JSON.parse(response.text) as { content?: { type?: string; text?: string }[] }
    return (body.content ?? [])
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('')
      .trim()
  }

  let response
  try {
    response = await httpText(endpoint.chatUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
        max_tokens: maxTokens,
      }),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw errorFromText(response.text, response.status, 'http', `HTTP ${response.status}`)
  }
  const body = JSON.parse(response.text) as {
    choices?: { message?: { content?: string } }[]
  }
  return (body.choices?.[0]?.message?.content ?? '').trim()
}
