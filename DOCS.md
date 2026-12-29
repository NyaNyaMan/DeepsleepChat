# DeepsleepChat 使用与配置文档

> 适用于 Android 客户端（包名 `com.deepseekchat.demo`，Android 8.0+）及同源静态网页版。  
> 原生容器架构与编译打包细节见 [ANDROID.md](ANDROID.md)，界面设计约定见 [DESIGN.md](DESIGN.md)。

---

## 目录

1. [安装与首次配置](#1-安装与首次配置)
2. [对话与渲染](#2-对话与渲染)
3. [语音输入](#3-语音输入)
4. [生图与产物库](#4-生图与产物库)
5. [个性化：用户指令与长期记忆](#5-个性化用户指令与长期记忆)
6. [接口与模型配置](#6-接口与模型配置)
7. [数据、权限与隐私](#7-数据权限与隐私)
8. [故障排查](#8-故障排查)
9. [已知限制](#9-已知限制)
10. [发版与更新约定](#10-发版与更新约定)
11. [版本历史](#11-版本历史)
12. [关键代码索引](#12-关键代码索引)

---

## 1. 安装与首次配置

从 [Releases](https://github.com/NyaNyaMan/DeepsleepChat/releases/latest) 下载 `app-release.apk`，或在源码目录执行 `pnpm build:apk` 后通过 `adb install -r build-output/app-release.apk` 安装。

- 桌面名称为 **DeepsleepChat**，安装标识 `com.deepseekchat.demo`，与官方 DeepSeek App（`com.deepseek.chat`）互不冲突，可同机共存。
- 首次打开会自动弹出「设置 → 接口」：选择服务商、粘贴 API Key、可选点击「测试连接」，关闭面板即可开始对话。
- 应用内支持检查更新（设置 → 数据 → 检查更新）：读取最新 GitHub Release，校验包名、`versionCode` 与完整签名证书后交由系统安装器安装。

---

## 2. 对话与渲染

- **流式交互**：实时流式输出，支持随时停止与符合条件的续写；支持编辑提问、重新生成与分支左右切换。
- **富文本渲染**：Markdown、GFM 表格、Prism 代码高亮、离线 KaTeX 数学与化学公式（`\ce{...}`）、Mermaid 流程图/思维导图等。
- **深度思考与搜索**：开启深度思考后，DeepSeek 与 OpenAI 兼容接口的 `reasoning_content` / `reasoning` 均展示在折叠思考块中；联网搜索与链接阅读依赖 DeepSeek 官方接口。
- **附件与朗读**：在移动端通过系统文件选择器选取附件，回复底部支持复制、朗读与重新生成。附件上传、语音输入与朗读仅在使用 DeepSeek 官方接口时可用。

---

## 3. 语音输入

点击输入框右侧麦克风图标切换至按住说话模式（仅 DeepSeek 官方接口可用）：

| 操作 | 行为 |
| --- | --- |
| 按住「按住 说话」 | 开始录音，显示实时声波与读秒 |
| 松手 | 结束录音并转写文字填入输入框，自动切回键盘态 |
| 上滑取消 | 区域变红，松手丢弃当前录音 |
| 时长不足 0.5 秒 | 视为误触，不发起请求 |
| 点击键盘图标 | 切回文字输入 |

首次点击语音按钮时会请求 `RECORD_AUDIO` 运行时权限；拒绝仅影响语音功能，不影响其他功能。

---

## 4. 生图与产物库

### 4.1 会话内生图面板

点击输入框工具栏中的图片图标，在输入框上方展开生图面板。提交后面板自动收起，任务以卡片形式写入当前会话（显示计时 → 成品图或具体错误原因），生成结果同时自动进入产物库。

### 4.2 参考图（P1–P6）

- 单次最多添加 **6 张**参考图；超大图自动压缩后发送，按添加顺序编号为 `P1`、`P2`…
- 请求时会自动把编号映射拼入提示词，便于在描述中直接指代「参考 P1 的构图」。
- 参考图列表按会话保存在内存中，重启或刷新后清空；已生成的图片可点击「用作参考图」或从产物库再次调出复用。

### 4.3 参数说明

| 参数 | 取值 | 说明 |
| --- | --- | --- |
| 比例 | `1:1` / `3:4` / `4:3` / `16:9` / `9:16` / 自定义 | 自定义宽高自动对齐至 8 的倍数 |
| 分辨率 | `1K` / `2K` / `4K` | 对应长边 1024 / 1536 / 2048，短边按比例计算 |
| 数量 | `1`–`4` | 对应请求字段 `n` |
| 种子 | 整数或留空 | 留空由服务端随机 |
| 反向提示词 | 文本 | 对应 `negative_prompt` |
| 参考图权重 | `0.2`–`1.0` | JSON 模式写入 `image_weight` 与提示词；multipart 模式写入提示词 |
| 额外参数 | JSON 对象 | 合并进请求体，用于服务商自定义扩展字段 |

面板底部提供「增强提示词」按钮，调用当前对话模型将简短描述扩写为完整画面提示词。

### 4.4 参考图发送方式

不同生图网关对参考图字段约定不同，可在「设置 → 接口 → 生图 → 高级设置」中切换：

| 模式 | 实际请求形式 | 适用场景 |
| --- | --- | --- |
| `auto`（默认） | 按模型名自动推断 | 大多数场景 |
| `image` | JSON，`"image": ["data:image/...;base64,..."]` | Seedream 4.0+ 及多数兼容网关 |
| `image`（裸 Base64） | 同上，去掉 `data:` 前缀 | 仅接收裸 Base64 的网关 |
| `image_url` | JSON，`"image_url": [...]` | 使用 `image_url` 字段的网关 |
| `images` | JSON，`"images": [...]` | 使用 `images` 字段的网关 |
| `multipart` | `POST {base}/images/edits`（`multipart/form-data`） | OpenAI `gpt-image-1` / `dall-e-2` |
| 不发送 | 仅发送提示词 | 纯文生图模型（如 `dall-e-3`、`*-t2i`） |

`auto` 规则：模型名包含 `gpt-image` 或 `dall-e-2` 时走 multipart `/images/edits`；包含 `dall-e-3` 时不发送参考图；其余默认走 `image`。

### 4.5 产物库

点击顶栏九宫格图标打开产物库，按时间倒序展示所有历史生图结果，支持预览、保存到系统相册/下载目录、删除以及一键设为参考图。图片原件以二进制 `Blob` 存在本地 IndexedDB `imageBlobs` 表中，会话消息与产物库共享同一份原件，避免 Base64 重复膨胀。

---

## 5. 个性化：用户指令与长期记忆

在「设置 → 个性化」中管理：

- **用户指令**：自定义系统提示词（例如回答语言、输出风格、专业背景），每次对话都会拼入 `system`。
- **长期记忆**：开启后，每轮对话结束会异步发起一次轻量非流式请求，提取稳定个人偏好并去重写入本地（单条 ≤ 120 字，上限 60 条，间隔 ≥ 20 秒）。支持手动新增、逐条删除、清空或随时关闭开关；关闭后不再提取也不注入。

---

## 6. 接口与模型配置

在「设置 → 接口」顶部可管理**多套配置档案**（新建、重命名、删除、一键切换）。每套档案独立保存「对话」与「生图」配置，并在子标签页中分开呈现：

### 6.1 对话标签页

常用字段前置（服务商、API Key、模型、接口地址），低频参数（温度、Top P、最大 tokens）默认折叠在「高级参数」中。

| 服务商预设 | 默认接口地址 | 协议 | 默认模型 |
| --- | --- | --- | --- |
| DeepSeek 官方 | `https://api.deepseek.com/anthropic/v1` | Anthropic 兼容 | `deepseek-flash` |
| OpenAI | `https://api.openai.com/v1` | OpenAI 兼容 | `gpt-4o-mini` |
| Moonshot / Kimi | `https://api.moonshot.cn/v1` | OpenAI 兼容 | `moonshot-v1-8k` |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` | OpenAI 兼容 | `glm-4-flash` |
| 硅基流动 | `https://api.siliconflow.cn/v1` | OpenAI 兼容 | `deepseek-ai/DeepSeek-V3` |
| OpenRouter | `https://openrouter.ai/api/v1` | OpenAI 兼容 | `deepseek/deepseek-chat` |
| 自定义 | 手动填写 | 可选 Anthropic / OpenAI | 手动填写 |

- **获取模型**：请求 `GET {baseUrl}/models` 并提供下拉点选（不会覆盖已填模型名）。
- **测试连接**：先探测 `/models`；若服务不支持模型列表（如 404/405），自动退回一次极短补全请求确认连通。

### 6.2 生图标签页

独立配置生图接口地址、API Key（留空自动复用对话 Key）与模型；生图路径、参考图发送方式、额外 JSON 参数收在「高级设置」中。留空生图地址即关闭生图入口。

---

## 7. 数据、权限与隐私

### 7.1 权限清单

| 权限 | 类型 | 说明 |
| --- | --- | --- |
| `INTERNET` / `ACCESS_NETWORK_STATE` | 普通 | 访问你配置的 API 服务与检查更新 |
| `RECORD_AUDIO` | 运行时 | 语音输入，仅在点击语音按钮时申请 |
| `MODIFY_AUDIO_SETTINGS` | 普通 | WebView 录音切换音频模式所需 |
| `REQUEST_INSTALL_PACKAGES` | 特殊 | 应用内更新时调起系统安装器 |

不申请存储权限：Android 10+ 通过 `MediaStore` 写入公共「下载」目录，Android 8/9 写入应用专属下载目录。

### 7.2 本地存储结构

- **`localStorage`**（`https://appassets.local`）：保存 API Key、接口档案、生成参数、用户指令、长期记忆、主题与语言设置（键名前缀沿用 `chat-demo:` 以保证升级兼容）。
- **`IndexedDB`**（`chat-demo` v13）：
  - `sessions` / `sessionSummaries`：对话与消息树、会话摘要索引
  - `files`：对话图片/文件附件原件
  - `artifacts` / `imageBlobs`：生图产物索引与去重二进制图片原件

### 7.3 备份与迁移边界

- **API Key 不备份、不导出**：Android Manifest 已关闭云备份与 Android 12+ 设备间数据迁移（`allowBackup="false"`、`fullBackupContent="false"`、`data_extraction_rules.xml`），且历史导出 ZIP 绝不包含 API Key 或任何设置项。
- **迁移仅包含对话记录**：设置 → 数据中的导出/导入仅处理会话记录与本地可用的对话图片附件；生图产物库（`artifacts` / `imageBlobs`）保持独立，不随对话 ZIP 导出迁移。详见 [src/services/chat/history/README.md](src/services/chat/history/README.md)。
- **零第三方追踪**：除发往你配置接口的请求外，不向任何第三方上报数据。

---

## 8. 故障排查

| 现象 | 可能原因 | 处理建议 |
| --- | --- | --- |
| 安装提示「应用未安装」或签名冲突 | 设备上存在同包名不同签名的旧包（极早期版本曾使用 `com.deepseek.chat`） | 卸载冲突旧包后重装（`com.deepseekchat.demo` 与官方 App 无冲突） |
| 点语音提示失败 | 麦克风权限被拒绝 | 前往「系统设置 → 应用 → DeepsleepChat → 权限」开启麦克风 |
| 切换第三方服务商后无法传附件/语音/朗读 | 这些能力依赖 DeepSeek 官方专属接口 | 切回 DeepSeek 官方预设，或在第三方模型下仅使用文本与生图能力 |
| 浏览器版调用自定义接口报 CORS 错误 | 浏览器受同源策略限制 | 在安卓 App 内使用（原生 HTTP 无 CORS 限制），或给网关开启 CORS |
| 参考图未生效或报字段不支持 | 网关所需字段名与当前模式不匹配，或模型为纯文生图 | 打开「设置 → 接口 → 生图 → 高级设置」切换参考图发送方式，或更换支持图生图的模型 |
| 检查更新失败 | GitHub API 无法访问或触发匿名限流 | 稍后重试，或直接前往 Releases 页面手动下载 |
| 更新时提示签名不一致 | 安装包与本机已装版本签名证书不同 | 卸载旧版后重新安装，正式发布应长期固定同一证书 |

---

## 9. 已知限制

1. **参考图列表仅存内存**：会话内待发送的参考图刷新后清空；已生成图片持久保存在产物库。
2. **生图产物不随对话 ZIP 迁移**：历史导入导出面向对话记录与对话附件，生图产物独立留存本机。
3. **附件 / 语音 / 朗读绑定 DeepSeek 官方接口**：其他 OpenAI / Anthropic 兼容网关不提供对等的 Files / ASR / TTS 接口。
4. **应用内更新需手动确认安装**：下载与证书校验自动完成，最终安装由系统安装器接管。

---

## 10. 发版与更新约定

应用内更新读取 GitHub `/releases/latest`，发布 Release 时保持以下三项一致：

| 项目 | 约定 |
| --- | --- |
| Tag | `vX.Y.Z`，与 `package.json` 的 `version`（即 `versionName`）一致 |
| 附件 | 至少包含一个 `.apk` 文件（建议命名为 `DeepsleepChat-X.Y.Z.apk`） |
| Release 正文首行 | 写明 `versionCode=N`，与 `android/app/build.gradle` 的 `versionCode` 一致 |

测试版本勾选 **Pre-release**，不会被正式版自动更新检测到。

---

## 11. 版本历史

| 版本 | versionCode | 主要变更 |
| --- | :---: | --- |
| `1.0.0` | 1 | 首个安卓版本：WebView 原生容器 + 离线网页资源、附件、语音、导出、返回键与状态栏适配 |
| `1.0.1` | 2 | 包名更改为 `com.deepseekchat.demo`，支持与官方 App 共存 |
| `1.0.2` | 3 | 修复语音权限申请时序与录音自动重试 |
| `1.0.3` | 4 | 补充 `MODIFY_AUDIO_SETTINGS`，修复授权后仍无法录音的问题 |
| `1.0.4` | 5 | 输入栏支持键盘 / 按住说话双模切换、上滑取消与短按误触提示 |
| `1.1.0` | 6 | 新增用户指令、长期记忆、多服务商与 OpenAI 协议适配、生图接口与品牌视觉 |
| `1.2.0` | 7 | 新增模型拉取与连通性测试、会话内生图面板、原生 HTTP 代发解决生图跨域 |
| `1.3.0` | 8 | 参考图 `P1`/`P2` 编号、会话内生图任务卡、完整生图参数、产物库与多套模型档案 |
| `1.4.0` | 9 | 参考图多发送模式与原生 multipart 上传、纯文生图与字段拒绝提示 |
| `1.4.1` | 10 | 统一应用命名为 DeepsleepChat |
| `1.5.0` | 11 | 应用内更新（GitHub Release 检测、下载、包名/版本/签名校验与系统安装器拉起） |
| `1.5.1` | 12 | 生图路径与 `gpt-image` 兼容修复、参考图复选与生成图上下文衔接 |
| `1.6.0` | 13 | 全链路原生流式 HTTP（彻底消除安卓端第三方对话/生图跨域）、Android 14+ 更新崩溃与防篡改校验修复、全面禁用备份与迁移以保护 API Key、IndexedDB v13 `imageBlobs` 二进制存储、设置页重构去冗余（对话/生图分页、低频项折叠）、安装包瘦身约 33%（Release APK ~1.3 MB）、补齐单测与 Android CI |

---

## 12. 关键代码索引

| 模块 | 路径 |
| --- | --- |
| 原生容器、assets 服务、CSP、权限与返回栈 | `android/app/src/main/java/com/deepseek/chat/MainActivity.java` |
| JS 桥（流式/普通/二进制/multipart HTTP、下载保存、更新） | `android/app/src/main/java/com/deepseek/chat/HostBridge.java` |
| 应用内更新（下载、主机白名单、私有目录拷贝与签名校验） | `android/app/src/main/java/com/deepseek/chat/UpdateManager.java` |
| 更新包只读 ContentProvider | `android/app/src/main/java/com/deepseek/chat/UpdateFileProvider.java` |
| 网页侧原生适配层与统一 HTTP 出口 | `src/app/native-host.ts`、`src/services/nativeHttp.ts` |
| 全局弹层 LIFO 返回栈与错误边界 | `src/components/base/backStack.ts`、`src/components/base/ErrorBoundary.tsx` |
| 协议适配、SSE 流解码与服务商预设 | `src/services/api/client.ts`、`src/services/api/sse.ts`、`src/services/api/providers.ts` |
| 设置与多档案管理、设置页组件 | `src/services/settings.ts`、`src/components/settings/` |
| 会话状态、IndexedDB v13 与历史导入导出 | `src/services/chat/store.ts`、`src/services/chat/db.ts`、`src/services/chat/backup.ts` |
| 生图、参考图、任务编排与产物库 | `src/services/image.ts`、`src/services/imageRefs.ts`、`src/services/imageTask.ts`、`src/services/artifacts.ts` |
| 个性化与长期记忆 | `src/services/personalization.ts`、`src/services/memory.ts` |
| URL / 图片安全校验 | `src/utils/url.ts` |
| 构建脚本与 KaTeX WOFF2 裁剪 | `scripts/build-web.mjs`、`scripts/build-apk.mjs`、`scripts/katex-woff2-loader.cjs` |
