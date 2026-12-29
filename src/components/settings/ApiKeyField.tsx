import { useState } from 'react'
import { IconEditOutline16 } from '../base/icons.js'
import { useSettings } from '../../services/settings.js'
import { useIsMobile } from '../../app/viewport.js'
import { IconButton } from '../base/IconButton.js'
import { useApiKeyForm } from './useApiKeyForm.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './Settings.module.css'

/** API Key 的编辑状态 */
export const useApiKeyEditor = () => {
  const apiKey = useSettings((state) => state.apiKey)
  const [editing, setEditing] = useState(false)
  const form = useApiKeyForm(() => setEditing(false))
  return { apiKey, editing, setEditing, form, showInput: !apiKey || editing }
}

export type ApiKeyEditor = ReturnType<typeof useApiKeyEditor>

/** API Key：与同页表单统一圆角和高度，桌面与移动端均在行内直接确认 */
export const ApiKeyField = ({ editor }: { editor: ApiKeyEditor }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const { apiKey, editing, setEditing, form, showInput } = editor

  return (
    <div className={styles.field}>
      <div className={styles.fieldLabel}>{t('apiKeyStart')}</div>
      {apiKey && !editing ? (
        <div className={styles.apiKeySaved}>
          <span className={styles.apiKeyMask}>{'•'.repeat(Math.min(24, apiKey.length))}</span>
          <IconButton
            tone="primary"
            icon={<IconEditOutline16 />}
            tooltip={t('apiKeyEdit')}
            onClick={() => setEditing(true)}
          />
        </div>
      ) : (
        <div className={styles.apiKeyInput}>
          <input
            type="password"
            placeholder={t('apiKeyPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            autoFocus={!isMobile || editing}
            value={form.value}
            onChange={(event) => form.setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                void form.submit()
              }
            }}
            onBlur={() => {
              if (apiKey && !form.value.trim()) {
                setEditing(false)
              }
            }}
          />
          {form.value.trim() ? (
            <>
              <span className={styles.divider} />
              <button
                type="button"
                className={styles.confirm}
                disabled={form.verifying}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void form.submit()}
              >
                {form.verifying ? t('apiKeyVerifying') : t('confirm')}
              </button>
            </>
          ) : null}
        </div>
      )}
      {showInput && form.error ? <div className={styles.error}>{form.error}</div> : null}
    </div>
  )
}
