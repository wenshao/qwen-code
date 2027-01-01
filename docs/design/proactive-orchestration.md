# Proactive delegation

[English](proactive-orchestration.md) | [简体中文](proactive-orchestration.zh-CN.md)

## Problem and scope

The deferred catalog named `create_sub_session` without saying when it helps, and the `agent` summary emphasized explicit requests. Even after adding generic parallel guidance, real-model evaluation showed models often fell back to parallel file writes or manual `git worktree add` instead of delegating to persistent sub-sessions. The goal is to encourage persistent sub-sessions and stacked worktrees where the runtime actually supports them, without requiring keywords, changing permissions or tool defaults, adding a scheduler, or authorizing publication.

## Decisions

- **Capability-gated system prompt (`core/prompts.ts`, `core/client.ts`, `core/sub-session-orchestration.ts`, `config/config.ts`, `cli/.../Session.ts`, `cli/.../acpAgent.ts`, `serve/sub-session-depth.ts`, `acp-bridge`, `acp-protocol`)**:
  - Track session-accurate local sub-session capabilities (`remainingDepth`, `worktreeIsolation`, `completionNotifications`):
    - The daemon computes `remainingDepth` (using the same parent-chain resolution as `assertMayDelegate`, including cold-restored transcripts with `worktreeRoot` and explicit `serve.maxSubSessionDepth > 1`, failing closed to `0` when cold metadata cannot be read or the daemon is stopping) and `worktreeIsolation` (`false` for `standalone` and `isolatedWorkspace`) and passes them on `session/new`, `session/load`, and `session/resume` via `SESSION_SUB_SESSION_CAPABILITIES_META_KEY` (honored only from a trusted daemon parent).
    - The ACP child combines that policy with `config.getChatRecordingService() !== undefined` for `completionNotifications` (matching `canAcceptBackgroundNotifications`) and refreshes both startup reminder and system instruction after `setTools()` (including after the batched `setTools()` in `acpAgent.ts` when `deferSetTools: true`).
  - When `mainSession` has a local Daemon spawner, reachable `create_sub_session` (directly declared or via deferred bridge in Direct mode; Code Mode returns early unchanged), and `remainingDepth > 0`:
    - State explicit tool precedence: prefer `create_sub_session` for independent features, fixes, and PRs; keep small, tightly coupled, or explicitly solo work local.
    - Include `isolation: "worktree"`, manual Git worktree avoidance, and verified-commit stacking (`baseSessionId` / `baseRef`) only when `worktreeIsolation` is `true`; otherwise explicitly state not to pass those flags.
    - Recommend `completion: "sent"` with `notifyOnCompletion: true` only when `completionNotifications` is `true`; otherwise recommend `completion: "first-turn"` because background completion notifications require chat recording.
  - When `remainingDepth === 0` (nesting depth cap reached), omit the `Task Orchestration` block so the capped sub-session focuses on its assigned scope instead of spawning rejected nested calls.
  - When no local Daemon spawner is wired or the tool is unreachable (plain CLI, Managed Hosted cross-Workspace sessions, disabled/unbridged tool), fall back to the concise runtime-neutral guidance if delegation is reachable, and never mention Daemon-only flags. Non-main sessions receive neither block.
- **Tool descriptions (`tools/agent/agent.ts`, `tools/create-sub-session.ts`)**:
  - Update `agent`'s first line to include substantial independent tasks, parallel checks, and reviews.
  - Derive `CreateSubSessionTool`'s `alwaysListsWhenToUse`, <=160-character first line, and body sections from the same resolved capabilities so the deferred catalog and tool description stay aligned with the system prompt: suppress catalog advertisement (`alwaysListsWhenToUse = false`) and warn against nested launches when `remainingDepth === 0`; omit worktree/stacking guidance when `worktreeIsolation === false`; and recommend `first-turn` (never `notifyOnCompletion: true`) when `completionNotifications === false`.
- **Non-goals**: No changes to Managed Hosted schema (`hosted-session-delegation.ts`), Code Mode, permissions, tool default values, PR binding, or `packages/qwen/src/acp/daemon-sub-sessions.ts` (parallel harness entry that does not yet consume `SESSION_SUB_SESSION_CAPABILITIES_META_KEY` or support `notifyOnCompletion`; the daemon degrades cleanly when the child ignores this `_meta` key).

## Verification

- Unit tests cover prompt capability gating (Daemon top-level, depth-capped sub-session, deeper `maxSubSessionDepth > 1`, standalone/non-worktree, `chatRecording: false`, Hosted/CLI, disabled, Code Mode deferred guard, non-main), `CreateSubSessionTool` capability-aligned catalog/descriptions, daemon nesting-depth resolution (live and cold restore), and `acpAgent` desktop batched registration (`subChanged` vs desktop-only).
- Isolated `qwen serve` first-request probes verify all three session boundaries end-to-end (depth-capped vs deeper sub-session, standalone session, `chatRecording: false` session, plus Headless vs standard Daemon) and confirm calls following the prompt succeed without pre-dispatch rejection.
- Real-model A/D evaluation on disposable isolated Git fixtures (without parallel/sub-session keywords) compares original baseline (A) against explicit precedence (D), plus an end-to-end live `qwen serve` run verifying real worktree creation, upstream commit ancestry, independent tests, local commits, completion notifications, and parent convergence.
