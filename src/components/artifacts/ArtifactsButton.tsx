import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { addRefs } from '../../services/imageRefs.js'
import { initArtifacts, removeArtifact, useArtifacts, type ArtifactItem } from '../../services/artifacts.js'
import { useChatStore } from '../../services/chat/store.js'
import { IconButton } from '../base/IconButton.js'
import { IconCloseOutline16, IconGalleryOutline20 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { resolveImageAsRefSrc, useImageSource } from '../image/useImageSource.js'
import styles from './Artifacts.module.css'

const ArtifactCell = ({
  item,
  onUse,
}: {
  item: ArtifactItem
  onUse: (item: ArtifactItem) => void
}) => {
  const t = useTranslate()
  const src = useImageSource(item.src, item.blobId)
  return (
    <div className={styles.cell}>
      <button type="button" className={styles.thumbButton} onClick={() => onUse(item)}>
        {src ? (
          <img
            className={styles.thumb}
            src={src}
            alt={item.prompt}
            loading="lazy"
            referrerPolicy="no-referrer"
          />
        ) : null}
      </button>
      <button
        type="button"
        className={styles.remove}
        aria-label={t('artifactsDelete')}
        onClick={() => void removeArtifact(item.id)}
      >
        <IconCloseOutline16 />
      </button>
      <span className={styles.meta} title={item.prompt}>
        {item.size}
      </span>
    </div>
  )
}

/** 右上角的产物库入口：打开弹窗时按需加载产物列表，避免启动即全量驻留内存 */
export const ArtifactsButton = () => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const items = useArtifacts((state) => state.items)
  const ready = useArtifacts((state) => state.ready)

  useEffect(() => {
    if (open) {
      void initArtifacts()
    }
  }, [open])

  const useAsRef = (item: ArtifactItem) => {
    void (async () => {
      try {
        const refSrc = await resolveImageAsRefSrc(item.src, item.blobId)
        if (!refSrc) {
          showToast({ key: 'imageRefUnreadable' })
          return
        }
        const added = addRefs(useChatStore.getState().activeId, [
          { name: item.prompt.slice(0, 20) || 'artifact', src: refSrc },
        ])
        showToast({ key: added > 0 ? 'artifactsAdded' : 'imageRefLimit' })
        if (added > 0) {
          setOpen(false)
        }
      } catch {
        showToast({ key: 'imageRefUnreadable' })
      }
    })()
  }

  return (
    <>
      <IconButton
        size="xl"
        tone="primary"
        icon={<IconGalleryOutline20 />}
        aria-label={t('artifactsOpen')}
        onClick={() => setOpen(true)}
      />
      {open ? (
        <Modal
          title={t('artifactsTitle')}
          closable
          className={styles.dialog}
          mainClassName={styles.main}
          onClose={() => setOpen(false)}
        >
          {ready && items.length === 0 ? (
            <div className={styles.empty}>{t('artifactsEmpty')}</div>
          ) : (
            <div className={styles.grid}>
              {items.map((item) => (
                <ArtifactCell key={item.id} item={item} onUse={useAsRef} />
              ))}
            </div>
          )}
        </Modal>
      ) : null}
    </>
  )
}
