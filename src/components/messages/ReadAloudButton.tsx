import { useTranslate } from '../../i18n/index.js'
import { supportsNativeFeatures } from '../../services/api/providers.js'
import {
  describeReadAloudError,
  toggleReadAloud,
  useReadAloud,
} from '../../services/speech/readAloud.js'
import { useSettings } from '../../services/settings.js'
import { IconPlayMediaOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { ReadingBars } from './ReadingBars.js'

/** 朗读按钮：未朗读时点击开始，加载中或朗读中点击停止；仅 DeepSeek 官方接口可用 */
export const ReadAloudButton = ({ messageId, text }: { messageId: string; text: string }) => {
  const t = useTranslate()
  useSettings((state) => state.apiPreset)
  useSettings((state) => state.apiBaseUrl)
  useSettings((state) => state.apiProtocol)
  const status = useReadAloud((state) => (state.messageId === messageId ? state.status : 'idle'))
  if (!supportsNativeFeatures() && status === 'idle') {
    return null
  }
  return (
    <IconButton
      icon={status === 'idle' ? <IconPlayMediaOutline16 /> : <ReadingBars mode={status} />}
      tooltip={status === 'idle' ? t('ttsPlay') : t('ttsStop')}
      tooltipPlacement="bottom"
      onClick={() =>
        toggleReadAloud(messageId, text, (error) => showToast(describeReadAloudError(error)))
      }
    />
  )
}
