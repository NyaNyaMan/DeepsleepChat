# DeepsleepChat

English | [简体中文](README.zh-CN.md)

DeepsleepChat is a standalone Android client for the DeepSeek API and OpenAI/Anthropic-compatible gateways. Built on [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo), it bundles the entire web interface inside a ~1.3 MB APK—no server, no runtime setup, just paste an API key on first launch.

Download the latest APK from [Releases](https://github.com/NyaNyaMan/DeepsleepChat/releases/latest).

- **User & Configuration Guide**: [DOCS.md](DOCS.md)
- **Android Container & Build Guide**: [ANDROID.md](ANDROID.md)
- **UI & Copy Conventions**: [DESIGN.md](DESIGN.md)

---

## Features

### Chat & Rendering

- Multi-session management with automatic titles, renaming, deletion, message editing, regeneration, and branch switching.
- Streaming replies, deep thinking (`reasoning_content`), web search, link reading, source citations, stop and continue.
- Markdown, Prism syntax highlighting, offline KaTeX math (`woff2`), and Mermaid diagrams.
- Hold-to-talk voice input with live waveform, attachment picker, and read-aloud playback (when using the official DeepSeek endpoint).

### Image Generation & Artifacts

- In-chat image generation panel with up to 6 numbered reference images (`P1`–`P6`), aspect ratio, resolution (`1K`/`2K`/`4K`), seed, negative prompt, weight, extra JSON parameters, and prompt enhancement.
- Flexible reference-image transport modes (`auto`, `image`, raw Base64, `image_url`, `images`, multipart `/images/edits`, or prompt-only).
- Local artifact gallery backed by deduplicated binary `Blob` storage for browsing, saving, and reusing outputs as references.

### Personalization & Multi-Profile

- Custom system instructions and opt-in long-term memory with manual edit/delete controls.
- Switchable API profiles (separate **Chat** and **Image** tabs per profile) with built-in presets for DeepSeek, OpenAI, Moonshot, Zhipu GLM, SiliconFlow, OpenRouter, and custom OpenAI/Anthropic endpoints.
- One-tap model discovery (`GET /models`) and connection testing.
- Chinese / English UI and Light / Dark / System themes.

### Android Container

- **Zero CORS issues on Android**: streaming chat, image generation, binary downloads, and model discovery all run through native HTTP (`HostBridge`).
- **In-app updates**: checks GitHub Releases, downloads via system `DownloadManager`, verifies package name, `versionCode`, and full signing certificate set before handing off to the system installer.
- **Compact & dependency-free**: pure Java Android shell, R8 minified, WOFF2-only KaTeX fonts, and lossless WebP assets (~1.3 MB release APK).

---

## Install

Download `app-release.apk` from [Releases](https://github.com/NyaNyaMan/DeepsleepChat/releases/latest) and open it on your Android device (Android 8.0+ / API 26+, allow installing unknown apps when prompted).

- Package ID: `com.deepseekchat.demo` (coexists cleanly alongside the official DeepSeek app `com.deepseek.chat`).
- On first launch, Settings opens automatically: choose a provider, paste your API key, and start chatting.

---

## Build from Source

Requirements: **Node.js 22.12+** (24 recommended), **pnpm**, **JDK 17–21**, and **Android SDK Platform 35**.

```sh
git clone https://github.com/NyaNyaMan/DeepsleepChat.git
cd DeepsleepChat
pnpm install
pnpm build:apk
```

- Release APK output: `build-output/app-release.apk` (~1.3 MB). If no local keystore exists, the script generates a local demo keystore under `android/keystore/` (excluded from git); replace it with your own signing certificate before public distribution.
- Debug APK output: `pnpm build:apk -- --debug` (uses `.debug` suffix and installs side-by-side as **DeepsleepChat Debug**).

### Static Web Build

The UI also builds as a standalone static site: `pnpm build` outputs `dist/` (the same bundle embedded into the APK). Serve `dist/` from any static host, or open `dist/index.html` directly when browser storage is enabled on `file://`. Note that in a desktop browser, third-party endpoints must allow CORS.

---

## Privacy & Data Storage

All data stays on your device and is only sent to the API endpoints you configure. There is no telemetry, analytics, or third-party SDK.

- **API keys & settings**: stored locally in WebView `localStorage`. Android cloud backup and Android 12+ device-to-device data transfer are explicitly disabled (`allowBackup="false"` and `data_extraction_rules.xml`), and API keys are never exported.
- **Conversations & attachments**: stored locally in IndexedDB (`sessions`, `sessionSummaries`, `files`).
- **Generated images & artifacts**: stored separately in IndexedDB (`artifacts`, `imageBlobs`) and excluded from conversation ZIP migration.
- **History import/export**: exports conversations and locally available image attachments as a ZIP archive (excluding API keys, settings, non-image attachments, and generated image artifacts). Importing validates the archive and replaces local conversations atomically. See [src/services/chat/history/README.md](src/services/chat/history/README.md) for format details.
- **Delete all chats**: clears local conversations, attachments, and unsent drafts while keeping your API keys and settings intact.

---

## Development

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the Rspack dev server |
| `pnpm build` | Build production web bundle into `dist/` |
| `pnpm build:apk` | Build web bundle and signed release APK into `build-output/` |
| `pnpm type` | Run TypeScript type checks |
| `pnpm lint` | Lint with oxlint |
| `pnpm test` | Run unit tests (`node --test`) |
| `pnpm format` | Format codebase with oxfmt |

[rspack.config.ts](rspack.config.ts) defaults to `https://api.deepseek.com` and exposes `createConfig({ apiOrigin, devServer })` for custom origins or dev proxies.

```text
src/
  app/                 App shell, Android host bridge adapter, themes, viewport
  components/          Chat, input, image panel, artifacts, settings, Markdown
  i18n/                Chinese and English translations
  services/
    api/               Anthropic/OpenAI protocol clients, SSE decoder, provider presets
    chat/              Sessions, message tree, IndexedDB storage, ZIP import/export
    markdown/          Markdown parsing, Prism highlight, KaTeX, Mermaid
    speech/            Audio recording (16 kHz PCM) and read-aloud playback
  utils/               Shared utilities (URL sanitization, etc.)
android/               Pure Java Android WebView container (Gradle + R8)
scripts/               Cross-platform web/APK build scripts & KaTeX WOFF2 loader
tests/                 Unit tests (SSE, ZIP, URL sanitization, memory, updater)
```

---

## License

[MIT](LICENSE). The build copies `LICENSE` to `dist/LICENSE`; include it when redistributing. Derived from [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) with the original copyright notice preserved in [LICENSE](LICENSE). Third-party dependencies remain subject to their respective licenses.
