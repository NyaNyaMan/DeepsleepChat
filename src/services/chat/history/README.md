# 历史导入导出

DeepsleepChat 沿用 `export_format_version: 3` 的历史会话 ZIP 归档格式，导出文件名为 `deepseek_data-日期.zip`。字段定义见 [format.ts](./format.ts)，校验规则见 [schema.ts](./schema.ts)。

## 归档结构

导出按以下顺序写入：

```text
manifest.json                                           格式版本（必须为首个条目）
chat_sessions/{session_id}.json                         全部会话 JSON（含消息树）
chat_session_index.json                                 会话索引
chat_sessions/{session_id}_files/{file_id}_{file_name}  本地可用的对话图片附件原件
```

导入同时兼容「会话 JSON 与该会话图片交错排列、索引位于末尾」的顺序。若存在 `user.json` 会直接跳过；本项目不导出任何账号信息或 API Key。图片附件按 `FILE.export_path` 匹配。

可选字段允许缺省；时间接受以 `Z` 结尾、带可选小数秒的 UTC 时间。校验后仅保留已定义字段，未知或无法解析的片段直接丢弃；容器或元数据字段非法时拒绝导入。

## 导入与原子替换

1. 用户确认覆盖后，先读取首条目校验格式与版本；不符合时立即失败，不中断当前生成。
2. 校验通过后停止进行中的流式回复，导入期间锁定会话修改。逐条解析会话并写入 IndexedDB 暂存区（`sessionsStaging` / `filesStaging`），按 `FILE.is_image` 保留图片身份并回填真实 MIME；图片按文件 ID 去重。
3. 确认索引与会话一一对应、消息树合法及 ZIP 完整后，在单个事务中用暂存区替换正式表（`sessions`、`sessionSummaries`、`files`）。任何阶段失败均保留原有数据，遗留暂存会在下次导入前清理。

消息树按 `id` / `parent_id` 还原，要求父消息 ID 小于子消息 ID、角色交替、根为提问。`current_message_id` 决定当前分支，其余节点默认选中 ID 最大的子消息。缺失原件的附件仅保留文件名与大小；带原件的导入图片会在首次用于请求时补传。

## 展示与上下文规则

- 展示提问、正文、思考、附件以及搜索、打开网页、页内查找步骤；`READ_LINK` 仅接受合法 HTTP / HTTPS 链接用于展示，仅含签名的记录用于请求上下文。
- `TIP`、`CONTENT_RISK`、`PARTIAL_FILE_READ`、`TOOL_IMAGE_SEARCH` 等无对应展示的片段直接丢弃；完整映射见 [toLocal.ts](./toLocal.ts)。
- `FINISHED` 映射为已完成，`INCOMPLETE` / `WIP` 映射为已停止，`FAILED` / `CONTEXT_LENGTH_EXCEEDED` / `TIMEOUT` 映射为错误，`CONTENT_FILTER` 映射为拒绝。
- 错误与模板回复保留在消息树中，其所在轮次不进入后续上下文；导入的回复统一设置 `prefix: false`（不支持续写）。

## 导出范围与隔离边界

- **仅迁移对话记录**：导出完整消息树、当前分支与本地存在的对话图片附件；非图片附件仅保留元数据。
- **不导出敏感配置与生图产物**：归档绝不包含 API Key、应用设置、用户指令、长期记忆，也不包含独立存储于 `artifacts` / `imageBlobs` 中的生图产物。
- **快照容错**：导出开始时固定会话列表与内存快照，流式中的会话在导出快照中自动收尾；若某条未打开的会话在导出期间已被删除，自动跳过而不中止整次导出。
- **不保留的本地运行态**：正文引用角标、非图片附件原件、模型名、思考签名、原始工具调用 ID、结构化错误对象、用量明细、非当前分支选择以及 `latestReminder` 快照。

## 模块与 ZIP 安全限制

| 文件 | 职责 |
| --- | --- |
| [format.ts](./format.ts)、[schema.ts](./schema.ts) | 归档类型与结构校验 |
| [toLocal.ts](./toLocal.ts)、[toArchive.ts](./toArchive.ts) | 归档与本地消息双向转换 |
| [importArchive.ts](./importArchive.ts)、[exportArchive.ts](./exportArchive.ts) | 条目读取、暂存写入与归档组装 |
| [zipReader.ts](./zipReader.ts)、[zipWriter.ts](./zipWriter.ts) | ZIP 读写、路径规范化、CRC 与解压体积上限校验 |
| [../backup.ts](../backup.ts) | 导入导出入口与串行队列 |

支持单卷 ZIP32 的 `STORE` / `DEFLATE`（导出使用 `STORE`），不支持 ZIP64、加密、分卷及非 UTF-8 非 ASCII 文件名，条目名按 NFC 规范比较。`zipReader.ts` 对单条目与总解压体积实施上限保护，防止恶意压缩包（ZIP Bomb）耗尽内存。
