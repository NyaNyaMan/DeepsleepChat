import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = {
  children: ReactNode
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode)
}

type State = {
  error: Error | null
}

/** 渲染错误边界：防止单条异常消息或运行时异常导致整个应用白屏 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  reset = () => {
    this.setState({ error: null })
  }

  override render() {
    const { error } = this.state
    if (!error) {
      return this.props.children
    }
    const { fallback } = this.props
    if (typeof fallback === 'function') {
      return fallback(error, this.reset)
    }
    if (fallback !== undefined) {
      return fallback
    }
    return (
      <div
        role="alert"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          height: '100%',
          padding: 24,
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 600 }}>界面渲染遇到异常</div>
        <div style={{ fontSize: 13, opacity: 0.7, maxWidth: 360, wordBreak: 'break-word' }}>
          {error.message}
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            padding: '8px 18px',
            borderRadius: 18,
            border: '1px solid currentColor',
            background: 'transparent',
            color: 'inherit',
            cursor: 'pointer',
          }}
        >
          重新加载
        </button>
      </div>
    )
  }
}
