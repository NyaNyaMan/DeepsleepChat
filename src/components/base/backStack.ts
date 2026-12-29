/**
 * 全局 LIFO 浮层关闭栈：统一协调桌面端 Escape 与安卓物理返回键。
 * 弹窗、抽屉、搜索面板、生图面板在挂载时注册自己的关闭回调，返回时优先关闭最上层。
 */

type DismissHandler = () => boolean

const stack: DismissHandler[] = []

/** 注册一个浮层关闭器，返回注销函数；关闭器返回 false 表示当前繁忙不可关闭（如正在删除） */
export const pushDismissHandler = (handler: DismissHandler): (() => void) => {
  stack.push(handler)
  return () => {
    const index = stack.lastIndexOf(handler)
    if (index !== -1) {
      stack.splice(index, 1)
    }
  }
}

/**
 * 尝试关闭最上层浮层：
 * - 栈为空返回 false（交给系统执行默认返回）
 * - 栈顶浮层存在时，无论是否允许关闭都返回 true（繁忙态阻止误退出应用）
 */
export const dismissTopLayer = (): boolean => {
  const top = stack.at(-1)
  if (!top) {
    return false
  }
  top()
  return true
}
