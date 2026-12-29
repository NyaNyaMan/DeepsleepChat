# 安卓容器与打包说明

> 面向使用者的功能、配置与排障见 [DOCS.md](DOCS.md)；本文聚焦原生容器设计、安全加固、瘦身策略与构建发布。

---

## 1. 架构概览

DeepsleepChat 采用「纯 Java 原生壳 + 离线内置 WebView 资源」架构：网页构建产物打进 APK 的 `assets/www`，通过虚拟安全源 `https://appassets.local` 由 `WebViewClient.shouldInterceptRequest` 直接从本地流式返回，零外部服务依赖、零第三方 Android SDK。

| 能力 | 浏览器环境 | 安卓容器实现 |
| --- | --- | --- |
| 页面与静态资源 | 静态托管服务器 | `MainActivity.serveAsset` 读取 `assets/www`，`static/` 附带长缓存头，`index.html` 附带严格 CSP |
| 持久化存储 | `localStorage` / `IndexedDB` | 虚拟 HTTPS 源 `https://appassets.local`（规避 `file://` 不透明源禁用存储的问题） |
| 第三方接口与流式回复 | `fetch`（受 CORS 限制） | `HostBridge` 原生 `HttpURLConnection`（支持 SSE 流式、JSON、multipart、二进制下载与请求取消，彻底绕过 CORS） |
| 文件与图片保存 | `<a download>` | `HostBridge` 分块写入或原生直下远程图，Android 10+ 写 `MediaStore.Downloads`，8/9 写应用专属目录 |
| 选择附件 | `<input type="file">` | `WebChromeClient.onShowFileChooser` 调起系统文件选择器 |
| 语音输入与朗读 | `getUserMedia` / `AudioContext` | 先申请 `RECORD_AUDIO` 再触发采集；声明 `MODIFY_AUDIO_SETTINGS` 保证音频模式切换正常 |
| 系统返回键 | 浏览器历史 | 网页侧维护 LIFO `backStack`，逐层关闭弹层/抽屉/面板；位于根页面时调用 `moveTaskToBack(false)` 退居后台 |
| 状态栏 / 边到边 | `theme-color` | `HostBridge.setChromeColor` 同步系统栏配色与图标明暗；API 30+ 通过 `WindowInsets` 适配边到边与输入法避让 |

---

## 2. 安全与隐私加固

- **禁止备份与设备迁移**：`AndroidManifest.xml` 设置 `android:allowBackup="false"`、`android:fullBackupContent="false"` 并配置 `res/xml/data_extraction_rules.xml` 排除全部域，确保本机 API Key 不会被云备份或 Android 12+ 设备对设备迁移带走。
- **严格源校验与 CSP**：仅允许 `https://appassets.local` 触发资产读取与权限授权；`index.html` 返回严格 `Content-Security-Policy`（`script-src 'self'; frame-src 'none'`），并关闭 `setAllowContentAccess`。
- **HTTP 重定向凭据隔离**：`HostBridge` 手动处理 30x 重定向，跨主机跳转时自动剥离 `Authorization`、`x-api-key` 等鉴权头；单次响应限制上限并支持 `httpAbort` 主动中断。
- **更新包防篡改**：`UpdateManager` 仅允许从 GitHub Releases 域名白名单下载，下载后先拷贝至应用私有目录 `files/updates/` 再校验包名、`versionCode` 与完整签名证书集合，最后通过只读 `UpdateFileProvider` 移交系统安装器；API 33+ 显式使用 `Context.RECEIVER_EXPORTED` 注册下载广播接收器。
- **生产日志收敛**：`WebView.setWebContentsDebuggingEnabled` 与 `onConsoleMessage` 仅在 `BuildConfig.DEBUG` 下启用。

---

## 3. 目录结构

```text
DeepsleepChat/
├── rspack.config.ts               # Web 构建配置（含重复依赖去重与 KaTeX 字体裁剪）
├── scripts/
│   ├── build-web.mjs              # 跨平台网页构建（pnpm build）
│   ├── build-apk.mjs              # 一键出包（pnpm build:apk）
│   └── katex-woff2-loader.cjs     # 剔除 KaTeX 旧格式 woff/ttf，仅保留 woff2
├── tests/                         # Node 原生单测（SSE、ZIP、URL 校验、记忆、更新器）
├── .github/workflows/android.yml  # GitHub Actions CI（type/lint/test/build/Android lint）
└── android/                       # 纯 Java 安卓工程（Gradle 8.11.1 + AGP 8.7.3）
    ├── settings.gradle
    ├── build.gradle
    ├── gradle.properties
    └── app/
        ├── build.gradle           # 自动读取 package.json versionName、R8 混淆与资源裁剪
        ├── proguard-rules.pro     # 仅保留 @JavascriptInterface 暴露方法
        └── src/main/
            ├── AndroidManifest.xml
            ├── java/com/deepseek/chat/
            │   ├── MainActivity.java
            │   ├── HostBridge.java
            │   ├── UpdateManager.java
            │   └── UpdateFileProvider.java
            └── res/
                ├── drawable-nodpi/ic_launcher_foreground.webp
                ├── mipmap-anydpi-v26/
                ├── values/ & values-night/
                └── xml/data_extraction_rules.xml
```

`syncWebAssets` 会在 Gradle `preBuild` 阶段自动将 `../dist` 同步到 `app/build/generated/webAssets/www`，不污染源码树；若 `dist/index.html` 缺失会直接中止构建，避免产出空壳包。

---

## 4. 环境要求与构建

| 依赖 | 版本要求 | 说明 |
| --- | --- | --- |
| Node.js | **22.12+**（推荐 24） | 前端构建与 `node --test` 单测 |
| pnpm | 10+ / 12+ | 包管理与脚本入口 |
| JDK | **17–21** | AGP 8.7 要求（不支持 JDK 25） |
| Android SDK | Platform 35 + Build-Tools 35 | `compileSdk 35`、`minSdk 26`、`targetSdk 34` |
| Gradle | 8.11.1 | 工程内置 wrapper |

```bash
pnpm install
pnpm build:apk              # 打包正式签名包 → build-output/app-release.apk
pnpm build:apk -- --debug   # 打包调试包 → build-output/app-debug.apk
```

也可以分步执行：

```bash
pnpm build
cd android && ./gradlew lint assembleRelease --console=plain
```

- **Debug / Release 共存**：`debug` 构建自动附加 `applicationIdSuffix '.debug'` 并命名为 **DeepsleepChat Debug**，可与正式版 `com.deepseekchat.demo` 同时安装在一台手机上调试。
- **签名证书**：`android/keystore.properties` 与 `android/keystore/` 均已排除在 git 之外。`pnpm build:apk` 在首次打正式包且未配置证书时，会使用环境变量传参调用 `keytool` 自动生成本地演示证书；公开发布请务必替换为长期固定的正式证书（更换证书后已安装用户需卸载重装）。

---

## 5. 安装包瘦身策略

当前 Release APK 约 **1.3 MB**（Web 产物 `dist/` 约 3.5 MB），主要依靠以下零损耗措施：

1. **R8 代码与资源裁剪**：Release 构建开启 `minifyEnabled true`、`shrinkResources true`，ProGuard 规则仅精确保留 `HostBridge` 中带 `@JavascriptInterface` 的桥接方法。
2. **KaTeX 仅保留 WOFF2**：Android 8.0+ WebView 及所有目标浏览器均原生支持 WOFF2，通过 `scripts/katex-woff2-loader.cjs` 移除 `.ttf` 与 `.woff` 回退（直接减少约 595 KB APK 体积）。
3. **依赖去重**：`rspack.config.ts` 固定 `katex$` 与 `mdast-util-find-and-replace$` 到单一版本，避免 `mermaid` 打包第二份 KaTeX。
4. **无损 WebP 素材**：欢迎页图标、侧边栏字标与桌面启动图标均以原分辨率无损 WebP 存储（减少约 55 KB）。
5. **剥离冗余元数据**：`build.gradle` 关闭 `dependenciesInfo` 与 `vcsInfo`，排除 `META-INF/com/android/build/gradle/**`。

---

## 6. 常见定制位置

| 定制项 | 文件位置 |
| --- | --- |
| 应用名 | `android/app/src/main/res/values/strings.xml`（`app_name`） |
| 版本号 | 根目录 `package.json`（`version`，Gradle 自动读取）与 `android/app/build.gradle`（`versionCode`） |
| 包名 | `android/app/build.gradle`（`applicationId`；勿改为官方包名 `com.deepseek.chat`） |
| 图标 | `android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.webp`、`values/colors.xml`、`src/assets/` |
| 默认 API 源 | `rspack.config.ts` 中 `createConfig({ apiOrigin })` |
| 更新检查源 | `src/services/updater.ts`（`RELEASES_API`）与 `UpdateManager.java` 主机白名单 |

---

## 7. 构建常见问题

- **JDK 版本不兼容（`Unsupported class file major version`）**：将 `JAVA_HOME` 指向 JDK 17 或 21，不要使用 JDK 25。
- **Gradle 或依赖下载缓慢**：可将 `android/gradle/wrapper/gradle-wrapper.properties` 的 `distributionUrl` 指向国内镜像（如 `https://mirrors.cloud.tencent.com/gradle/gradle-8.11.1-bin.zip`），并在本机 `~/.gradle/init.gradle` 配置阿里云 Maven 镜像。
- **本地验证 CI 全流程**：

```bash
pnpm type && pnpm lint && pnpm test && pnpm build
cd android && ./gradlew lint assembleDebug --console=plain
```
