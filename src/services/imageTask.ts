import { translate, isTranslationKey } from '../i18n/index.js'
import { createId } from '../utils/id.js'
import { ApiError } from './api/client.js'
import { addArtifact } from './artifacts.js'
import * as db from './chat/db.js'
import { appendImageTask, finishImageTask, type FinishedImageItem } from './chat/store.js'
import {
  resolveImageSize,
  generateImage,
  imageExtensionFromUrl,
  type ImageParams,
} from './image.js'
import { refLabel, type RefImage } from './imageRefs.js'
import { base64ToBlob, splitDataUrl } from './nativeHttp.js'
import { useSettings } from './settings.js'

/** 把接口错误转成界面上能看懂的一句话 */
export const describeImageError = (error: unknown): string => {
  if (error instanceof ApiError) {
    if (error.localMessage) {
      return translate(error.localMessage.key, error.localMessage.params)
    }
    return error.message
  }
  if (error instanceof Error) {
    return error.message
  }
  return isTranslationKey('imageFailed') ? translate('imageFailed') : String(error)
}

export type ImageTaskInput = {
  prompt: string
  params: ImageParams
  refs: RefImage[]
}

/**
 * 将 data: URL 转为二进制 Blob 存入 imageBlobs 表，避免多兆 base64 重复塞进会话 JSON 与产物库；
 * 远程 URL 保持原样存储。
 */
const persistImageOutput = async (rawUrl: string): Promise<FinishedImageItem> => {
  const data = splitDataUrl(rawUrl)
  const ext = imageExtensionFromUrl(rawUrl)
  if (!data) {
    return { url: rawUrl, ext }
  }
  try {
    const blob = base64ToBlob(data.base64, data.mime)
    const blobId = createId()
    await db.saveImageBlob(blobId, blob)
    return { url: '', blobId, ext }
  } catch (error) {
    db.reportStorageError('save generated image blob')(error)
    // 落 Blob 失败时退回内联 URL，保证本次结果不丢失
    return { url: rawUrl, ext }
  }
}

/**
 * 发起一次生图：先写入会话里的「生成中」消息，再请求接口，最后把结果或错误写回同一条消息。
 * 同时把生成的图片存入产物库（与会话共享同一份 Blob 原件）。
 */
export const startImageTask = async (
  sessionId: string | null,
  input: ImageTaskInput
): Promise<void> => {
  const { prompt, params } = input
  const size = resolveImageSize(params)
  const refs = input.refs.map((item, index) => ({ label: refLabel(index), src: item.src }))
  const english = useSettings.getState().locale === 'en-US'

  const hints = [params.aspect === 'custom' ? `${size.width}×${size.height}` : params.aspect]
  if (params.count > 1) {
    hints.push(english ? `${params.count} images` : `${params.count} 张`)
  }
  if (params.seed !== null) {
    hints.push(`seed ${params.seed}`)
  }
  if (params.negativePrompt.trim()) {
    hints.push(english ? 'with negative prompt' : '含反向提示词')
  }

  const created = appendImageTask(sessionId, {
    prompt,
    sizeLabel: size.label,
    refLabels: refs.map((ref) => ref.label),
    paramHint: hints.join(' · '),
  })
  if (!created) {
    return
  }

  try {
    const result = await generateImage({ prompt, params, refs })
    const items = await Promise.all(result.urls.map(persistImageOutput))
    await finishImageTask(created.sessionId, created.messageId, {
      items,
      size: result.size,
    })
    const { imageModel } = useSettings.getState()
    for (const item of items) {
      void addArtifact({
        src: item.url,
        blobId: item.blobId,
        prompt,
        size: result.size,
        model: imageModel,
        sessionId: created.sessionId,
      })
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[image] task failed:', error)
    await finishImageTask(created.sessionId, created.messageId, {
      error: describeImageError(error),
    })
  }
}
