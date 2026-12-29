import { useTranslate } from '../../i18n/index.js'
import { memo, useEffect, useRef, useState } from 'react'
import { useTheme } from '../../app/theme.js'
import { renderMermaid } from '../../services/markdown/mermaid.js'

/** 流式按 code 变化防抖绘制并保留上次有效图（不再 100ms 空轮询）；回答结束后立即绘制完整图。 */
export const MermaidDiagram = memo(function MermaidDiagram({
  code,
  loading,
}: {
  code: string
  loading: boolean
}) {
  const t = useTranslate()
  const dark = useTheme() === 'dark'
  const [result, setResult] = useState({ svg: '', failedCode: null as string | null })
  const displayedCodeRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    displayedCodeRef.current = undefined
  }, [dark])

  useEffect(() => {
    const trimmed = code.trim()
    if (!trimmed) {
      return
    }
    let cancelled = false

    const draw = async (input: string) => {
      if (input === displayedCodeRef.current || cancelled) {
        return
      }
      const svg = await renderMermaid(input, dark, () => cancelled)
      if (svg && !cancelled) {
        displayedCodeRef.current = input
        setResult({ svg, failedCode: null })
      }
    }

    const run = async () => {
      try {
        await draw(code)
      } catch {
        if (cancelled) {
          return
        }
        if (loading) {
          // 流式末行可能尚未闭合，退回绘制前面的完整行
          const text = code.trimEnd()
          const lineEnd = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'))
          const prefix = text.slice(0, Math.max(0, lineEnd))
          if (prefix && !displayedCodeRef.current?.startsWith(prefix)) {
            try {
              await draw(prefix)
            } catch {
              // 保留已有有效图
            }
          }
        } else {
          setResult({ svg: '', failedCode: code })
        }
      }
    }

    if (!loading) {
      void run()
      return () => {
        cancelled = true
      }
    }

    const timer = setTimeout(() => {
      void run()
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [code, dark, loading])

  if (!code.trim() || !result.svg) {
    return (
      <div className="md-mermaid-status" role="status">
        {!loading && !code.trim()
          ? t('mermaidEmpty')
          : !loading && result.failedCode === code
            ? t('mermaidRenderFail')
            : t('mermaidLoading')}
      </div>
    )
  }

  return <div className="md-mermaid-diagram" dangerouslySetInnerHTML={{ __html: result.svg }} />
})
