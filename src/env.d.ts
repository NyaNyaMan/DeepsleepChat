declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

declare module '*.css' {}

/** 公开 API 的地址，见 rspack.config.ts 的 createConfig */
declare const __API_ORIGIN__: string

/** Prism 语言包通过副作用注册到全局 Prism */
declare module 'prismjs/components/*' {}

/** KaTeX 化学公式扩展通过副作用注册到 KaTeX */
declare module 'katex/contrib/mhchem' {}

/** 图片素材以 URL 形式导入（rspack asset/resource） */
declare module '*.png' {
  const source: string
  export default source
}

declare module '*.webp' {
  const source: string
  export default source
}

declare module '*.svg' {
  const source: string
  export default source
}
