# 主动委派

[English](proactive-orchestration.md) | [简体中文](proactive-orchestration.zh-CN.md)

## 问题与范围

此前延迟工具目录仅列出 `create_sub_session` 名称、没有说明适用时机，`agent` 摘要也偏重用户显式请求。即便补充了泛化的并行提示，真实模型对照也显示模型常退回并行写文件或手动 `git worktree add`，而不主动使用持久子会话。目标是在运行时确实支持的前提下，让模型无需关键词就主动使用持久子会话和堆叠 worktree，同时不改变权限或工具默认值、不引入新调度器、也不授予发布权限。

## 决策

- **按能力门控的系统提示（`core/prompts.ts`、`core/client.ts`、`core/sub-session-orchestration.ts`、`config/config.ts`、`cli/.../Session.ts`、`cli/.../acpAgent.ts`、`serve/sub-session-depth.ts`、`acp-bridge`、`acp-protocol`）**：
  - 按会话精确追踪三项本地子会话能力（`remainingDepth`、`worktreeIsolation`、`completionNotifications`）：
    - Daemon 使用与 `assertMayDelegate` 同源的父链深度解析（含携带 `worktreeRoot` 的冷恢复 transcript 及显式 `serve.maxSubSessionDepth > 1`，元数据不可读或正在停机时保守回退为 `0`）计算 `remainingDepth` 与 `worktreeIsolation`（`standalone` 与 `isolatedWorkspace` 为 `false`），并在 `session/new`、`session/load`、`session/resume` 中通过 `SESSION_SUB_SESSION_CAPABILITIES_META_KEY` 下发（ACP 子进程仅在受信任的 Daemon 父进程下采纳）。
    - ACP 子进程结合 `config.getChatRecordingService() !== undefined` 计算 `completionNotifications`（与 `canAcceptBackgroundNotifications` 同源），并在 `setTools()` 之后（含 `deferSetTools: true` 时在 `acpAgent.ts` 合并 `setTools()` 之后）依次刷新启动提醒和系统指令。
  - 当主会话绑定了本地 Daemon spawner、`create_sub_session` 可达（Direct 模式直接声明或经延迟工具桥可达；Code Mode 由独立分支提前返回不变）且 `remainingDepth > 0` 时：
    - 明确工具优先级：独立功能、修复和 PR 优先使用 `create_sub_session`；小任务、紧耦合或明确独自完成的工作留在本地。
    - 仅在 `worktreeIsolation === true` 时包含 `isolation: "worktree"`、避免手动建 Git worktree 与基于已验证上游提交堆叠（`baseSessionId` / `baseRef`）；否则显式声明本会话不要传入这些参数。
    - 仅在 `completionNotifications === true` 时推荐 `completion: "sent"` + `notifyOnCompletion: true`；否则推荐 `completion: "first-turn"`（后台完成通知依赖聊天记录）。
  - 当 `remainingDepth === 0`（已达嵌套深度上限）时，不注入 `Task Orchestration` 块，避免鼓励已达上限的子会话发起必然被拒的嵌套委派。
  - 当无本地 Daemon spawner 或工具不可达（普通 CLI、Managed Hosted 跨 Workspace 会话、禁用或未桥接工具）时，仅在存在其他可达委派能力时回退为精简通用单行提示，绝不提及 Daemon 专属参数。非主会话两段均不注入。
- **工具描述（`tools/agent/agent.ts`、`tools/create-sub-session.ts`）**：
  - 更新 `agent` 首行，覆盖边界清晰的独立任务、并行检查与评审。
  - 由同一套解析后的能力驱动 `CreateSubSessionTool` 的 `alwaysListsWhenToUse`、<=160 字符首行与正文，使延迟目录、工具说明和系统提示始终一致：`remainingDepth === 0` 时关闭目录推销（`alwaysListsWhenToUse = false`）并说明已达嵌套上限；`worktreeIsolation === false` 时省去 worktree/堆叠推荐；`completionNotifications === false` 时推荐 `first-turn` 并明确禁止设置 `notifyOnCompletion: true`。
- **非目标**：不改动 Managed Hosted 工具声明（`hosted-session-delegation.ts`）、Code Mode、权限模型、工具参数默认值、PR 绑定，也不改动 `packages/qwen/src/acp/daemon-sub-sessions.ts`（平行 harness 入口暂未消费 `SESSION_SUB_SESSION_CAPABILITIES_META_KEY` 且不支持 `notifyOnCompletion`；子进程忽略该 `_meta` 键时 Daemon 正常降级）。

## 验证

- 单元测试覆盖系统提示能力门控（Daemon 顶层、已达嵌套上限子会话、`maxSubSessionDepth > 1` 嵌套子会话、standalone/无 worktree、关闭 `chatRecording`、Hosted/普通 CLI、禁用、Code Mode 延迟守卫与非主会话）、`CreateSubSessionTool` 能力对齐目录与正文、Daemon 嵌套深度解析（实时与冷恢复）以及 `acpAgent` 桌面批量注册分支（`subChanged` 与仅 desktop 变化）。
- 隔离的 `qwen serve` 首请求探针端到端校验三类会话边界（已达上限 vs 允许深嵌套子会话、standalone 会话、`chatRecording: false` 会话，以及 Headless vs 标准 Daemon），确认按提示发起的调用不被 Daemon 前置拒绝。
- 在一次性隔离 Git 夹具上开展真实模型 A/D 对照（输入不含并行/子会话关键词），比较原始基线（A）与显式优先级（D），并运行真实 `qwen serve` 全链路端到端验证，核实实际 worktree 创建、上游提交祖先链、独立测试、本地提交、完成通知和父会话收敛。
