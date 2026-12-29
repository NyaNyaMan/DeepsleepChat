/**
 * 外链与图片地址的协议白名单校验，防止 javascript: / intent: / file: 等危险协议注入。
 */

export const sanitizeExternalUrl = (
  raw: string | null | undefined,
  { allowMailto = false, addHttps = false }: { allowMailto?: boolean; addHttps?: boolean } = {}
): string | undefined => {
  if (!raw) {
    return undefined
  }
  let value = raw.trim()
  if (!value) {
    return undefined
  }
  if (addHttps && !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(value)) {
    value = `https://${value}`
  }
  try {
    const parsed = new URL(value)
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      (allowMailto && parsed.protocol === 'mailto:')
    ) {
      return parsed.toString()
    }
    return undefined
  } catch {
    return undefined
  }
}

const SAFE_DATA_IMAGE = /^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,/i

/** 仅允许 http/https、blob 或非 SVG 的位图 data URL */
export const isSafeImageUrl = (raw: string | null | undefined): boolean => {
  if (!raw) {
    return false
  }
  const value = raw.trim()
  if (SAFE_DATA_IMAGE.test(value) || value.startsWith('blob:')) {
    return true
  }
  return sanitizeExternalUrl(value) !== undefined
}
