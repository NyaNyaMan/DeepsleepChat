# DeepsleepChat

[English](README.md) | 简体中文

DeepsleepChat 是面向 DeepSeek API 及 OpenAI / Anthropic 兼容接口的独立安卓客户端。项目基于 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) 构建，将整套网页界面离线打进约 1.3 MB 的 APK，无需服务器与环境配置，首次打开填入 API Key 即可使用。

前往 [Releases](https://github.com/NyaNyaMan/DeepsleepChat/releases/latest) 下载最新安装包。

- **使用与配置文档**：[DOCS.md](DOCS.md)
- **安卓容器与构建说明**：[ANDROID.md](ANDROID.md)
- **界面与文案规范**：[DESIGN.md](DESIGN.md)

---

## 核心特性

### 对话与渲染

- 多会话管理、自动标题、重命名与删除；支持编辑提问、重新生成与消息分支切换。
- 流式输出、深度思考（`reasoning_content`）、联网搜索、链接阅读与来源引用；支持停止与续写。
- Markdown、Prism 代码高亮、离线 KaTeX 数学公式（`woff2`）与 Mermaid 图表。
- 按住说话语音输入（含实时声波）、系统文件选择器上传附件与回复朗读（DeepSeek 官方接口）。

### 生图与产物库

- 会话内生图面板，支持最多 6 张编号参考图（`P1`–`P6`）、比例、分辨率（`1K`/`2K`/`4K`）、种子、反向提示词、参考权重、额外 JSON 参数与提示词增强。
- 多种参考图传输模式（`auto`、`image`、裸 Base64、`image_url`、`images`、multipart `/images/edits`、仅文生图），适配主流生图网关。
- 本地产物库采用二进制 `Blob` 去重存储，支持浏览、保存与一键复用为参考图。

### 个性化与多套配置

- 自定义用户指令与可开关的长期记忆，支持手动增删与清空。
- 多套模型配置一键切换；设置页按「对话 / 生图」分页组织，内置 DeepSeek、OpenAI、Moonshot、智谱 GLM、硅基流动、OpenRouter 及自定义接口预设。
- 一键拉取模型列表（`GET /models`）与连通性测试。
- 支持简体中文 / English 界面与浅色 / 深色 / 跟随系统主题。

### 安卓原生容器

- **彻底解决移动端跨域**：对话流式请求、生图、二进制下载与模型列表统一走原生 HTTP（`HostBridge`），第三方网关无 CORS 报错。
- **应用内更新**：检查 GitHub Release，通过系统 `DownloadManager` 下载并校验包名、`versionCode` 与完整签名证书后交由系统安装器安装。
- **轻量化、零第三方 SDK**：纯 Java 原生壳 + R8 混淆裁剪 + KaTeX 仅保留 WOFF2 字体 + 无损 WebP 素材，Release APK 仅约 1.3 MB。

---

## 安装

在 [Releases](https://github.com/NyaNyaMan/DeepsleepChat/releases/latest) 下载 `app-release.apk`，传到手机打开并按提示允许「安装未知来源应用」（需 Android 8.0 / API 26 及以上）。

- 包名：`com.deepseekchat.demo`，可与官方 DeepSeek App（`com.deepseek.chat`）共存。
- 首次启动会自动弹出设置页：选择服务商、粘贴 API Key、关闭面板即可开始对话。

---

## 从源码构建

环境要求：**Node.js 22.12+**（推荐 24）、**pnpm**、**JDK 17–21**、**Android SDK Platform 35**。

```sh
git clone https://github.com/NyaNyaMan/DeepsleepChat.git
cd DeepsleepChat
pnpm install
pnpm build:apk
```

- 正式包输出至 `build-output/app-release.apk`（约 1.3 MB）。本地无签名配置时脚本会自动在 `android/keystore/` 生成演示证书（已加入 `.gitignore`），公开发布前请替换为自己的正式证书。
- 调试包执行 `pnpm build:apk -- --debug`，包名自动附加 `.debug`（应用名 **DeepsleepChat Debug**），可与正式版同机共存。

### 网页静态构建

同一套界面可直接打包为静态站点：`pnpm build` 输出 `dist/`（亦即 APK 内置的资源）。可托管到任意静态服务器，或在浏览器允许 `file://` 存储时直接打开 `dist/index.html`。浏览器模式下调用第三方接口需目标服务允许 CORS。

---

## 隐私与数据存储

除你主动发起的接口请求外，所有数据仅保存在本机；无任何统计、遥测或第三方 SDK。

- **API Key 与设置**：保存在应用内 WebView 的 `localStorage`。已显式关闭 Android 云备份与 Android 12+ 设备间数据迁移（`allowBackup="false"` 与 `data_extraction_rules.xml`），API Key 不会被系统备份，也不参与导出迁移。
- **会话与附件**：保存在本机 IndexedDB（`sessions`、`sessionSummaries`、`files`）。
- **生图结果与产物库**：独立保存在 IndexedDB（`artifacts`、`imageBlobs`），不随对话历史 ZIP 导出迁移。
- **历史导入导出**：仅迁移对话记录与本地可用的图片附件（不包含 API Key、应用设置、非图片附件原件与生图产物）。导入前先完整校验，再原子替换本地会话；归档格式见 [src/services/chat/history/README.md](src/services/chat/history/README.md)。
- **删除所有对话**：清空本机会话、附件原件与草稿，保留 API Key 与应用设置，不影响已上传到服务端的文件。

---

## 开发

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动 Rspack 开发服务器 |
| `pnpm build` | 构建生产网页产物到 `dist/` |
| `pnpm build:apk` | 构建网页并打包签名正式 APK 到 `build-output/` |
| `pnpm type` | 运行 TypeScript 类型检查 |
| `pnpm lint` | 运行 oxlint 代码检查 |
| `pnpm test` | 运行单元测试（`node --test`） |
| `pnpm format` | 使用 oxfmt 格式化代码 |

[rspack.config.ts](rspack.config.ts) 默认指向 `https://api.deepseek.com`，可通过 `createConfig({ apiOrigin, devServer })` 自定义默认地址或开发代理。

```text
src/
  app/                 应用壳、安卓原生桥接适配、主题与视口管理
  components/          对话、输入、生图面板、产物库、设置与 Markdown 组件
  i18n/                中英文文案
  services/
    api/               Anthropic / OpenAI 协议适配、SSE 解码与服务商预设
    chat/              会话状态、消息树、IndexedDB 存储与历史 ZIP 导入导出
    markdown/          Markdown 解析、Prism 高亮、KaTeX 公式与 Mermaid 图表
    speech/            16 kHz 录音与朗读播放
  utils/               通用工具（外链与图片 URL 安全校验等）
android/               纯 Java 安卓 WebView 容器（Gradle + R8）
scripts/               跨平台构建脚本与 KaTeX WOFF2 字体裁剪 Loader
tests/                 单元测试（SSE、ZIP、URL 安全校验、记忆与更新器）
```

---

## 许可证

[MIT](LICENSE)。构建时会自动将 `LICENSE` 复制到 `dist/LICENSE`，分发时请一并保留。本项目基于 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) 改造，原始版权声明保留于 [LICENSE](LICENSE)；第三方依赖遵循各自许可证。
