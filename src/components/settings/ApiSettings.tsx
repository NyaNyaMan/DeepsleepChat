import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { ApiError } from '../../services/api/client.js'
import {
  PROVIDERS,
  endpointIssue,
  findProvider,
  resolveEndpoint,
} from '../../services/api/providers.js'
import { listModels, testConnection, type EndpointKind } from '../../services/models.js'
import { resolveRefPlan } from '../../services/image.js'
import type { ImageRefMode } from '../../services/settings.js'
import {
  createProfile,
  deleteProfile,
  renameProfile,
  setApiConfig,
  setChatParams,
  setImageConfig,
  setImageExtra,
  switchProfile,
  useSettings,
  type ApiProtocol,
} from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { IconEditOutline16, IconNewChatOutline20, IconTrashOutline16 } from '../base/icons.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { ApiKeyField, type ApiKeyEditor } from './ApiKeyField.js'
import styles from './Settings.module.css'

const PROTOCOL_OPTIONS: {
  value: ApiProtocol
  label: 'apiProtocolAnthropic' | 'apiProtocolOpenai'
}[] = [
  { value: 'anthropic', label: 'apiProtocolAnthropic' },
  { value: 'openai', label: 'apiProtocolOpenai' },
]

type Status = { tone: 'ok' | 'error'; text: string }

const describeError = (error: unknown, t: ReturnType<typeof useTranslate>): string => {
  if (error instanceof ApiError && error.localMessage) {
    return t(error.localMessage.key, error.localMessage.params)
  }
  return error instanceof Error && error.message ? error.message : String(error)
}

/** 模型输入 + 获取列表 + 测试连接 */
const ModelField = ({
  kind,
  value,
  placeholder,
  onChange,
}: {
  kind: EndpointKind
  value: string
  placeholder: string
  onChange: (value: string) => void
}) => {
  const t = useTranslate()
  const [models, setModels] = useState<string[] | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState<'models' | 'test' | null>(null)

  const run = async (mode: 'models' | 'test') => {
    setBusy(mode)
    setStatus(null)
    try {
      if (mode === 'models') {
        const list = await listModels(kind)
        setModels(list)
        setStatus({ tone: 'ok', text: t('modelsFetched', { count: list.length }) })
      } else {
        await testConnection(kind)
        setStatus({ tone: 'ok', text: t('connectionOk') })
      }
    } catch (error) {
      setStatus({
        tone: 'error',
        text: t('connectionFailed', { message: describeError(error, t) }),
      })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={styles.fieldStack}>
      <input
        className={styles.input}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
      {models && models.length > 0 ? (
        <Select
          value={value}
          options={models.map((item) => ({ value: item, label: item }))}
          onChange={onChange}
          placeholder={t('modelPick')}
          ariaLabel={t('modelPick')}
        />
      ) : null}
      <div className={styles.modelActions}>
        <Button
          variant="outlined"
          size="s"
          disabled={busy !== null}
          onClick={() => void run('models')}
        >
          {busy === 'models' ? t('fetchingModels') : t('fetchModels')}
        </Button>
        <Button
          variant="outlined"
          size="s"
          disabled={busy !== null}
          onClick={() => void run('test')}
        >
          {busy === 'test' ? t('testing') : t('testConnection')}
        </Button>
        {status ? (
          <span className={status.tone === 'ok' ? styles.statusOk : styles.statusError}>
            {status.text}
          </span>
        ) : null}
      </div>
    </div>
  )
}

/**
 * 接口设置：
 * - 顶部一行配置方案切换
 * - 二级分段「对话 / 生图」，常用字段前置，低频参数默认折叠，手机一屏可见
 */
export const ApiSettings = ({ editor }: { editor: ApiKeyEditor }) => {
  const t = useTranslate()
  const [subTab, setSubTab] = useState<'chat' | 'image'>('chat')
  const [chatAdvanced, setChatAdvanced] = useState(false)
  const [imageAdvanced, setImageAdvanced] = useState(false)

  const apiPreset = useSettings((state) => state.apiPreset)
  const apiBaseUrl = useSettings((state) => state.apiBaseUrl)
  const apiModel = useSettings((state) => state.apiModel)
  const apiProtocol = useSettings((state) => state.apiProtocol)
  const imageBaseUrl = useSettings((state) => state.imageBaseUrl)
  const imageModel = useSettings((state) => state.imageModel)
  const imageApiKey = useSettings((state) => state.imageApiKey)

  const profiles = useSettings((state) => state.profiles)
  const activeProfileId = useSettings((state) => state.activeProfileId)
  const chatParams = useSettings((state) => state.chatParams)
  const imageExtra = useSettings((state) => state.imageExtra)
  const imageRefMode = useSettings((state) => state.imageRefMode)
  const imagePath = useSettings((state) => state.imagePath)

  const [renaming, setRenaming] = useState<string | null>(null)
  const [nameDraft, setNameDraft] = useState('')
  const [baseDraft, setBaseDraft] = useState(apiBaseUrl)
  const [imageBaseDraft, setImageBaseDraft] = useState(imageBaseUrl)
  const [imageKeyDraft, setImageKeyDraft] = useState(imageApiKey)
  const [imagePathDraft, setImagePathDraft] = useState(imagePath)
  const [extraDraft, setExtraDraft] = useState(imageExtra)

  useEffect(() => {
    setBaseDraft(apiBaseUrl)
  }, [apiBaseUrl])

  useEffect(() => {
    setImageBaseDraft(imageBaseUrl)
    setImageKeyDraft(imageApiKey)
  }, [imageBaseUrl, imageApiKey])

  useEffect(() => {
    setImagePathDraft(imagePath)
  }, [imagePath])

  useEffect(() => {
    setExtraDraft(imageExtra)
  }, [imageExtra])

  const preset = findProvider(apiPreset)
  const refPlan = resolveRefPlan()
  const endpoint = resolveEndpoint()
  const custom = apiPreset === 'custom'
  const protocol = apiProtocol || preset.protocol
  const issue = endpointIssue(endpoint)

  const chatParamSummary = [
    chatParams.temperature !== undefined ? `T ${chatParams.temperature}` : null,
    chatParams.topP !== undefined ? `P ${chatParams.topP}` : null,
    chatParams.maxTokens !== undefined ? `${chatParams.maxTokens}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  const imageAdvSummary = [
    imageRefMode !== 'auto' ? imageRefMode : null,
    imagePath.trim() ? imagePath.trim() : null,
    imageExtra.trim() ? 'JSON' : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className={styles.apiLayout}>
      <div className={styles.profileBar}>
        <div className={styles.profileRow}>
          <Select
            value={activeProfileId}
            options={profiles.map((item) => ({ value: item.id, label: item.name }))}
            onChange={switchProfile}
            ariaLabel={t('profileTitle')}
          />
          <IconButton
            icon={<IconNewChatOutline20 />}
            tooltip={t('profileNew')}
            onClick={() => {
              createProfile(`${t('profileTitle')} ${profiles.length + 1}`)
              showToast({ key: 'profileCreated' })
            }}
          />
          <IconButton
            icon={<IconEditOutline16 />}
            tooltip={t('profileRename')}
            onClick={() => {
              const current = profiles.find((item) => item.id === activeProfileId)
              setNameDraft(current?.name ?? '')
              setRenaming(activeProfileId)
            }}
          />
          <IconButton
            icon={<IconTrashOutline16 />}
            tooltip={t('profileDelete')}
            disabled={profiles.length <= 1}
            onClick={() => {
              deleteProfile(activeProfileId)
              showToast({ key: 'profileDeleted' })
            }}
          />
        </div>
        {renaming ? (
          <input
            className={styles.input}
            value={nameDraft}
            autoFocus
            placeholder={t('profileNamePlaceholder')}
            onChange={(event) => setNameDraft(event.target.value)}
            onBlur={() => {
              if (nameDraft.trim()) {
                renameProfile(renaming, nameDraft.trim())
              }
              setRenaming(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.currentTarget.blur()
              }
            }}
          />
        ) : null}
      </div>

      <div className={styles.subTabs} role="tablist" aria-label={t('settingDialogAsideApiOptionLabel')}>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'chat'}
          className={clsx(styles.subTab, subTab === 'chat' && styles.subTabActive)}
          onClick={() => setSubTab('chat')}
        >
          {t('apiTabChat')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'image'}
          className={clsx(styles.subTab, subTab === 'image' && styles.subTabActive)}
          onClick={() => setSubTab('image')}
        >
          {t('apiTabImage')}
        </button>
      </div>

      {subTab === 'chat' ? (
        <div className={styles.fieldGroup}>
          <div className={styles.field}>
            <div className={styles.fieldLabel}>{t('apiProviderLabel')}</div>
            <Select
              value={apiPreset}
              options={PROVIDERS.map((item) => ({ value: item.id, label: item.label }))}
              onChange={(value) => {
                setApiConfig({
                  apiPreset: value,
                  apiBaseUrl: '',
                  apiModel: '',
                  apiProtocol: '',
                })
              }}
              ariaLabel={t('apiProviderLabel')}
            />
          </div>

          <ApiKeyField editor={editor} />

          <div className={styles.field}>
            <div className={styles.fieldLabel}>{t('apiModelLabel')}</div>
            <ModelField
              kind="chat"
              value={apiModel}
              placeholder={preset.model || t('apiModelPlaceholder')}
              onChange={(value) => setApiConfig({ apiModel: value })}
            />
            {issue === 'apiModelMissing' ? (
              <div className={styles.statusError}>{t('apiModelMissing')}</div>
            ) : null}
          </div>

          <div className={styles.field}>
            <div className={styles.fieldLabel}>{t('apiBaseUrlLabel')}</div>
            <input
              className={styles.input}
              value={baseDraft}
              placeholder={preset.baseUrl || t('apiBaseUrlPlaceholder')}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setBaseDraft(event.target.value)}
              onBlur={() => setApiConfig({ apiBaseUrl: baseDraft.trim() })}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.currentTarget.blur()
                }
              }}
            />
            {issue === 'apiBaseUrlMissing' ? (
              <div className={styles.statusError}>{t('apiBaseUrlMissing')}</div>
            ) : null}
          </div>

          {custom ? (
            <div className={styles.field}>
              <div className={styles.fieldLabel}>{t('apiProtocolLabel')}</div>
              <Select
                value={protocol}
                options={PROTOCOL_OPTIONS.map((item) => ({
                  value: item.value,
                  label: t(item.label),
                }))}
                onChange={(value) => setApiConfig({ apiProtocol: value })}
                ariaLabel={t('apiProtocolLabel')}
              />
            </div>
          ) : null}

          <div className={styles.disclosure}>
            <button
              type="button"
              className={styles.disclosureBtn}
              aria-expanded={chatAdvanced}
              onClick={() => setChatAdvanced((open) => !open)}
            >
              <span>{t('chatParamsTitle')}</span>
              {chatParamSummary ? (
                <span className={styles.disclosureSummary}>{chatParamSummary}</span>
              ) : null}
              <span
                className={clsx(
                  styles.disclosureCaret,
                  chatAdvanced && styles.disclosureCaretOpen
                )}
              />
            </button>
            {chatAdvanced ? (
              <div className={styles.disclosureBody}>
                <div className={styles.paramsRow}>
                  <label className={styles.paramField}>
                    <span>{t('chatTemperature')}</span>
                    <input
                      className={styles.input}
                      type="number"
                      step={0.1}
                      min={0}
                      max={2}
                      value={chatParams.temperature ?? ''}
                      placeholder="1.0"
                      onChange={(event) =>
                        setChatParams({
                          temperature:
                            event.target.value === '' ? undefined : Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label className={styles.paramField}>
                    <span>{t('chatTopP')}</span>
                    <input
                      className={styles.input}
                      type="number"
                      step={0.05}
                      min={0}
                      max={1}
                      value={chatParams.topP ?? ''}
                      placeholder="1.0"
                      onChange={(event) =>
                        setChatParams({
                          topP: event.target.value === '' ? undefined : Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label className={styles.paramField}>
                    <span>{t('chatMaxTokens')}</span>
                    <input
                      className={styles.input}
                      type="number"
                      step={256}
                      min={1}
                      value={chatParams.maxTokens ?? ''}
                      placeholder="4096"
                      onChange={(event) =>
                        setChatParams({
                          maxTokens:
                            event.target.value === '' ? undefined : Number(event.target.value),
                        })
                      }
                    />
                  </label>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className={styles.fieldGroup}>
          <div className={styles.field}>
            <div className={styles.fieldLabel}>{t('imageBaseUrlLabel')}</div>
            <input
              className={styles.input}
              value={imageBaseDraft}
              placeholder={t('imageBaseUrlPlaceholder')}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setImageBaseDraft(event.target.value)}
              onBlur={() =>
                setImageConfig({ imageBaseUrl: imageBaseDraft.trim().replace(/\/+$/, '') })
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.currentTarget.blur()
                }
              }}
            />
          </div>

          <div className={styles.field}>
            <div className={styles.fieldLabel}>{t('imageApiKeyLabel')}</div>
            <input
              className={styles.input}
              type="password"
              value={imageKeyDraft}
              placeholder={t('imageApiKeyPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setImageKeyDraft(event.target.value)}
              onBlur={() => setImageConfig({ imageApiKey: imageKeyDraft.trim() })}
            />
          </div>

          <div className={styles.field}>
            <div className={styles.fieldLabel}>{t('imageModelLabel')}</div>
            <ModelField
              kind="image"
              value={imageModel}
              placeholder={t('imageModelLabel')}
              onChange={(value) => setImageConfig({ imageModel: value })}
            />
            {refPlan.maybeUnsupported ? (
              <div className={styles.statusError}>{t('imageRefWarnUnsupported')}</div>
            ) : null}
          </div>

          <div className={styles.disclosure}>
            <button
              type="button"
              className={styles.disclosureBtn}
              aria-expanded={imageAdvanced}
              onClick={() => setImageAdvanced((open) => !open)}
            >
              <span>{t('imageAdvancedSettings')}</span>
              {imageAdvSummary ? (
                <span className={styles.disclosureSummary}>{imageAdvSummary}</span>
              ) : null}
              <span
                className={clsx(
                  styles.disclosureCaret,
                  imageAdvanced && styles.disclosureCaretOpen
                )}
              />
            </button>
            {imageAdvanced ? (
              <div className={styles.disclosureBody}>
                <div className={styles.field}>
                  <div className={styles.fieldLabel}>{t('imageRefModeLabel')}</div>
                  <Select
                    value={imageRefMode}
                    options={[
                      { value: 'auto', label: t('imageRefModeAuto') },
                      { value: 'image', label: t('imageRefModeImage') },
                      { value: 'image-raw', label: t('imageRefModeImageRaw') },
                      { value: 'image-url', label: t('imageRefModeImageUrl') },
                      { value: 'images', label: t('imageRefModeImages') },
                      { value: 'edits', label: t('imageRefModeEdits') },
                      { value: 'off', label: t('imageRefModeOff') },
                    ]}
                    onChange={(value) => setImageConfig({ imageRefMode: value as ImageRefMode })}
                    ariaLabel={t('imageRefModeLabel')}
                  />
                </div>

                <div className={styles.field}>
                  <div className={styles.fieldLabel}>{t('imagePathLabel')}</div>
                  <input
                    className={styles.input}
                    value={imagePathDraft}
                    placeholder={t('imagePathHint')}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => setImagePathDraft(event.target.value)}
                    onBlur={() =>
                      setImageConfig({
                        imagePath: imagePathDraft.trim() ? imagePathDraft.trim() : '',
                      })
                    }
                  />
                </div>

                <div className={styles.field}>
                  <div className={styles.fieldLabel}>{t('imageExtraLabel')}</div>
                  <textarea
                    className={styles.textarea}
                    rows={2}
                    value={extraDraft}
                    placeholder={t('imageExtraPlaceholder')}
                    onChange={(event) => setExtraDraft(event.target.value)}
                    onBlur={() => setImageExtra(extraDraft.trim())}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}
