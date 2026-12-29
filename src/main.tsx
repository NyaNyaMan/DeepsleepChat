import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { setupNativeHost } from './app/native-host.js'
import { ErrorBoundary } from './components/base/ErrorBoundary.js'
import './app/theme.css'
import './app/global.css'

setupTheme()
// 在安卓容器内接管下载、外链、返回键与状态栏；浏览器中为空操作
setupNativeHost()

createRoot(document.getElementById('root') as HTMLElement).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
)
