import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { addMemory, clearMemories, removeMemory } from '../../services/memory.js'
import { setCustomInstructions, setMemoryEnabled, useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { IconCloseOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import styles from './Settings.module.css'

/**
 * 个性化：用户指令 + 长期记忆。
 * 控件与短占位语自解释，不堆多余说明小字。
 */
export const PersonalSettings = () => {
  const t = useTranslate()
  const customInstructions = useSettings((state) => state.customInstructions)
  const memoryEnabled = useSettings((state) => state.memoryEnabled)
  const memories = useSettings((state) => state.memories)

  const [draft, setDraft] = useState(customInstructions)
  const [newMemory, setNewMemory] = useState('')
  const dirty = draft !== customInstructions

  const commitInstructions = () => {
    setCustomInstructions(draft)
    showToast({ key: 'customInstructionsSaved' })
  }

  const submitMemory = () => {
    const text = newMemory.trim()
    if (!text) {
      return
    }
    addMemory(text)
    setNewMemory('')
  }

  return (
    <div className={styles.sectionStack}>
      <section className={styles.sectionBlock}>
        <div className={styles.headerRow}>
          <div className={styles.label}>{t('customInstructionsLabel')}</div>
          <Button
            variant={dirty ? 'primary' : 'outlined'}
            size="s"
            disabled={!dirty}
            onClick={commitInstructions}
          >
            {t('customInstructionsSave')}
          </Button>
        </div>
        <textarea
          className={styles.textarea}
          rows={4}
          value={draft}
          placeholder={t('customInstructionsPlaceholder')}
          onChange={(event) => setDraft(event.target.value)}
        />
      </section>

      <section className={styles.sectionBlock}>
        <div className={styles.headerRow}>
          <div className={styles.label}>{t('memoryTitle')}</div>
          <div className={styles.headerActions}>
            {memories.length > 0 ? (
              <button
                type="button"
                className={styles.memoryClear}
                onClick={() => {
                  clearMemories()
                  showToast({ key: 'memoryCleared' })
                }}
              >
                {t('memoryClear')}
              </button>
            ) : null}
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={memoryEnabled}
                onChange={(event) => setMemoryEnabled(event.target.checked)}
              />
              <span className={styles.switchTrack} />
              {t('memoryEnabledLabel')}
            </label>
          </div>
        </div>

        <div className={styles.memoryAdd}>
          <input
            className={styles.input}
            value={newMemory}
            placeholder={t('memoryPlaceholder')}
            onChange={(event) => setNewMemory(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault()
                submitMemory()
              }
            }}
          />
          <Button variant="outlined" size="m" disabled={!newMemory.trim()} onClick={submitMemory}>
            {t('memoryAdd')}
          </Button>
        </div>

        {memories.length > 0 ? (
          <div className={styles.memoryList}>
            {memories.map((item) => (
              <div key={item.id} className={styles.memoryItem}>
                <span className={styles.memoryText}>{item.text}</span>
                <IconButton
                  icon={<IconCloseOutline16 />}
                  tooltip={t('delete')}
                  onClick={() => removeMemory(item.id)}
                />
              </div>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  )
}
