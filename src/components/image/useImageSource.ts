import { useEffect, useState } from 'react'
import * as db from '../../services/chat/db.js'

/**
 * 解析图片展示地址：
 * - 若有 blobId，按需从 IndexedDB imageBlobs 表读取 Blob 并创建 ObjectURL，组件卸载时自动释放；
 * - 否则直接返回远程 URL 或兼容旧数据的 data: URL。
 */
export const useImageSource = (url: string, blobId?: string): string => {
  const [objectUrl, setObjectUrl] = useState('')

  useEffect(() => {
    if (!blobId) {
      setObjectUrl('')
      return
    }
    let cancelled = false
    let created = ''
    void db.loadImageBlob(blobId).then((blob) => {
      if (cancelled || !blob) {
        return
      }
      created = URL.createObjectURL(blob)
      setObjectUrl(created)
    })
    return () => {
      cancelled = true
      if (created) {
        URL.revokeObjectURL(created)
      }
    }
  }, [blobId])

  return blobId ? objectUrl : url
}

/** 将 blobId 或 url 解析为可作为参考图提交的 data URL / 远程 URL */
export const resolveImageAsRefSrc = async (url: string, blobId?: string): Promise<string> => {
  if (!blobId) {
    return url
  }
  const blob = await db.loadImageBlob(blobId)
  if (!blob) {
    return url
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(blob)
  })
}
