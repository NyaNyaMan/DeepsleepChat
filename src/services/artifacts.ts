import { create } from 'zustand'
import { createId } from '../utils/id.js'
import * as db from './chat/db.js'
import type { StoredArtifact } from './chat/db.js'

/**
 * 产物库：所有生成过的图片，全局一份，按时间倒序。
 * 仅在打开产物库时按需从 IndexedDB 加载元数据，图片二进制存放于 imageBlobs 表，避免启动即全量驻留内存。
 */

export type ArtifactItem = StoredArtifact

type ArtifactsState = { items: ArtifactItem[]; ready: boolean }

export const useArtifacts = create<ArtifactsState>(() => ({ items: [], ready: false }))

let loading: Promise<void> | null = null

export const initArtifacts = (): Promise<void> => {
  if (useArtifacts.getState().ready) {
    return Promise.resolve()
  }
  loading ??= db
    .loadArtifacts()
    .then((stored) => {
      // 合并加载前新生成的条目，按 id 去重并维持时间倒序
      useArtifacts.setState((state) => {
        const seen = new Set<string>()
        const merged = [...state.items, ...stored]
          .filter((item) => {
            if (seen.has(item.id)) {
              return false
            }
            seen.add(item.id)
            return true
          })
          .sort((a, b) => b.createdAt - a.createdAt)
        return { items: merged, ready: true }
      })
    })
    .catch((error) => {
      db.reportStorageError('load artifacts')(error)
      loading = null
    })
  return loading
}

export const addArtifact = async (item: {
  src: string
  blobId?: string
  prompt: string
  size: string
  model: string
  sessionId: string | null
}): Promise<ArtifactItem> => {
  const record: ArtifactItem = { id: createId(), createdAt: Date.now(), ...item }
  // 注意：不可在这里提前把 ready 置为 true，否则未打开过产物库时会跳过历史条目的加载
  useArtifacts.setState((state) => ({ items: [record, ...state.items] }))
  try {
    await db.saveArtifact(record)
  } catch (error) {
    db.reportStorageError('save artifact')(error)
  }
  return record
}

export const removeArtifact = async (id: string): Promise<void> => {
  useArtifacts.setState((state) => ({ items: state.items.filter((item) => item.id !== id) }))
  try {
    await db.deleteArtifact(id)
  } catch (error) {
    db.reportStorageError('delete artifact')(error)
  }
}
