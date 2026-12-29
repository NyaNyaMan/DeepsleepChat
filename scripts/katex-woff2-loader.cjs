// 仅保留 KaTeX 的 woff2 字体声明，移除面向旧浏览器的 woff/ttf 回退，大幅缩减打包体积。
// 目标环境（Chrome >= 105 / Safari >= 16 / Firefox >= 110 / Android WebView API 26+）均原生支持 woff2。
module.exports = function stripLegacyKatexFonts(source) {
  return source.replace(
    /,url\(fonts\/[^)]+\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g,
    ''
  )
}
