/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

/** Daemon-supplied static sub-session policy for a session. */
export interface LocalSubSessionPolicy {
  /** Remaining nesting levels available for new local sub-sessions (0 = at cap). */
  remainingDepth: number;
  /** Whether `isolation: "worktree"` and stacked worktree bases are supported here. */
  worktreeIsolation: boolean;
}

/** Effective runtime capabilities shared by system prompt and tool description. */
export interface LocalSubSessionCapabilities extends LocalSubSessionPolicy {
  /** Whether the caller can accept background completion notifications. */
  completionNotifications: boolean;
}

export interface LocalSubSessionCapabilityConfig {
  getSessionSourceType?: () => string | undefined;
  getLocalSubSessionPolicy?: () => LocalSubSessionPolicy | undefined;
  getChatRecordingService?: () => unknown;
}

export const DEFAULT_LOCAL_SUB_SESSION_CAPABILITIES: LocalSubSessionCapabilities =
  {
    remainingDepth: 1,
    worktreeIsolation: true,
    completionNotifications: true,
  };

export function resolveLocalSubSessionCapabilities(
  config: LocalSubSessionCapabilityConfig | undefined,
): LocalSubSessionCapabilities {
  const sourceType = config?.getSessionSourceType?.();
  const policy = config?.getLocalSubSessionPolicy?.();
  const remainingDepth =
    policy !== undefined &&
    Number.isInteger(policy.remainingDepth) &&
    policy.remainingDepth >= 0
      ? policy.remainingDepth
      : sourceType === 'sub_session'
        ? 0
        : 1;
  const worktreeIsolation =
    policy?.worktreeIsolation !== false && sourceType !== 'standalone';
  const completionNotifications =
    typeof config?.getChatRecordingService === 'function'
      ? config.getChatRecordingService() !== undefined
      : true;
  return { remainingDepth, worktreeIsolation, completionNotifications };
}

export function formatLocalSubSessionOrchestrationGuidance(
  toolName: string,
  capabilities: LocalSubSessionCapabilities,
): string {
  if (capabilities.remainingDepth <= 0) {
    return '';
  }
  const lines = [
    `- **Task Orchestration:** When ${toolName} is available:`,
    `  - Prefer ${toolName} for independent features, fixes, and PRs.`,
  ];
  if (capabilities.worktreeIsolation) {
    lines.push(
      '  - Prefer isolation: "worktree" over manually creating Git worktrees for delegated development.',
    );
  }
  lines.push(
    capabilities.completionNotifications
      ? '  - Use completion: "sent" with notifyOnCompletion: true for independent asynchronous work.'
      : '  - Use completion: "first-turn" to wait for results (background completion notifications require chat recording).',
  );
  if (capabilities.worktreeIsolation) {
    lines.push(
      '  - For dependent changes, verify the upstream commit first, then use baseSessionId or baseRef.',
      '  - Do not substitute parallel file edits or manual Git worktrees for independent delegation.',
    );
  } else {
    lines.push(
      '  - Do not pass isolation: "worktree", baseSessionId, or baseRef in this session.',
    );
  }
  lines.push('  - Keep small, tightly coupled, or explicitly solo work local.');
  return `${lines.join('\n')}\n`;
}

export function buildCreateSubSessionDescription(
  capabilities: LocalSubSessionCapabilities,
): {
  alwaysListsWhenToUse: boolean;
  description: string;
  notifyOnCompletionParamDescription: string;
} {
  const { remainingDepth, worktreeIsolation, completionNotifications } =
    capabilities;

  const notifyOnCompletionParamDescription =
    remainingDepth <= 0
      ? 'Unavailable in this session because the sub-session nesting depth cap has been reached.'
      : !completionNotifications
        ? 'Unavailable in this session because chat recording is disabled. Do not set `notifyOnCompletion: true` here; use `completion: "first-turn"` instead.'
        : worktreeIsolation
          ? "With completion 'sent', start a turn here when the sub-session completes, fails or is cancelled, and pass its result. Only needed for a new sub-session in the current workspace; other `sent` calls always do this."
          : "With completion 'sent', start a turn here when the sub-session completes, fails or is cancelled, and pass its result.";

  if (remainingDepth <= 0) {
    const firstLine =
      'Run a prompt in a separate sub-session (sub-session nesting depth cap reached in this session; do not create nested sub-sessions).';
    return {
      alwaysListsWhenToUse: false,
      notifyOnCompletionParamDescription,
      description:
        `${firstLine}\n` +
        'This session has reached the sub-session nesting depth cap. The daemon ' +
        'rejects further sub-session launches, follow-ups, and cross-workspace ' +
        'delegation from this session; complete your assigned scope locally ' +
        'instead of calling this tool.',
    };
  }

  const firstLine = worktreeIsolation
    ? completionNotifications
      ? 'Prefer create_sub_session for independent features, fixes, and PRs instead of implementing them sequentially yourself. Use isolated or stacked worktrees.'
      : 'Prefer create_sub_session for independent features, fixes, and PRs using isolated or stacked worktrees and completion: "first-turn".'
    : completionNotifications
      ? 'Prefer create_sub_session for independent tasks instead of implementing them sequentially yourself. Omit worktree isolation in this session.'
      : 'Prefer create_sub_session for independent tasks using completion: "first-turn". Omit worktree isolation in this session.';

  const leadParagraph = worktreeIsolation
    ? 'Reuse one owner per PR and check for an existing owner before creating another. ' +
      (completionNotifications
        ? 'For independent local edits prefer `isolation: "worktree"`, `completion: "sent"` and `notifyOnCompletion: true`. '
        : 'For independent local edits prefer `isolation: "worktree"` and `completion: "first-turn"` (background completion notifications require chat recording and are unavailable in this session). ') +
      'Keep delegated work within its assigned scope. '
    : (completionNotifications
        ? 'For independent tasks prefer `completion: "sent"` and `notifyOnCompletion: true`, and omit `isolation: "worktree"`, `baseSessionId`, and `baseRef` (worktree isolation is unsupported in this session). '
        : 'For independent tasks use `completion: "first-turn"` (background completion notifications require chat recording and are unavailable in this session), and omit `isolation: "worktree"`, `baseSessionId`, and `baseRef` (worktree isolation is unsupported in this session). ') +
      'Keep delegated work within its assigned scope. ';

  const sentModeLine = completionNotifications
    ? worktreeIsolation
      ? '- `sent`: returns without waiting for the result. A follow-up ' +
        'returns once queued. When the sub-session runs in another workspace, or ' +
        'when you follow one up, you are told when it finishes, with its ' +
        'result. For a new sub-session in the current workspace, set ' +
        '`notifyOnCompletion: true` to be told as well. That result comes ' +
        'back on its own: when nothing else is left to do, end your turn ' +
        'instead of waiting or polling, and do not ask the sub-session to ' +
        'report back (for example with send_message).'
      : '- `sent`: returns without waiting for the result. For a new ' +
        'sub-session in this session, set `notifyOnCompletion: true` to be ' +
        'told when it finishes, with its result. That result comes back on ' +
        'its own: when nothing else is left to do, end your turn instead of ' +
        'waiting or polling, and do not ask the sub-session to report back ' +
        '(for example with send_message).'
    : worktreeIsolation
      ? '- `sent`: returns without waiting for the result, only for a new ' +
        'sub-session in the current workspace without `notifyOnCompletion`. ' +
        'Because chat recording is disabled in this session, background ' +
        'completion notifications are unavailable: do not set ' +
        '`notifyOnCompletion: true`, and do not use `sent` for follow-ups ' +
        '(`sessionId`), another `workspace`, or another `daemon`. Use ' +
        '`first-turn` whenever you need the result or for follow-ups and ' +
        'cross-workspace calls.'
      : '- `sent`: returns without waiting for the result, only for a new ' +
        'local sub-session without `notifyOnCompletion`. Because chat ' +
        'recording is disabled in this session, background completion ' +
        'notifications are unavailable: do not set `notifyOnCompletion: true`; ' +
        'use `first-turn` whenever you need the result.';

  const workspaceAndTail = worktreeIsolation
    ? '## Workspace and isolation\n' +
      'Omit `workspace` to inherit the current workspace. Use ' +
      '`isolation: "worktree"` for parallel edits in the current workspace.\n' +
      'Set `workspace` when the delegated task needs to run in another ' +
      'workspace registered with this daemon. The sub-session uses the ' +
      "destination workspace's own instructions, skills and settings. " +
      'A selector for the current workspace follows ' +
      'the ordinary permission flow; explicitly named workspaces stay ' +
      'blocked in Plan mode. Cross-workspace calls need one-time ' +
      'approval in default/auto-edit, use the classifier in auto, and are ' +
      'auto-approved in yolo; deny and explicit ask rules still apply. ' +
      'Both workspaces must be trusted; an unknown name is refused with ' +
      'the list of workspaces you can use.' +
      '\n\n' +
      '## Stacked worktrees\n' +
      'For separately reviewable layers, start downstream work from a verified ' +
      'upstream commit without waiting for merge when safe. Check the base ' +
      'contains all prerequisites; dependency labels do not merge code. ' +
      'Verify the PR target separately and publish only with authorization.\n' +
      'With `isolation: "worktree"`, set `baseSessionId` to stack on another ' +
      "session in this workspace: the new checkout starts at that session's " +
      'committed HEAD (never its uncommitted edits) and records its branch ' +
      'as the base, so the change overview shows only the new work. Or set ' +
      '`baseRef` to start from an existing branch, tag or commit. The two ' +
      'are mutually exclusive, and an unresolvable base is refused rather ' +
      'than silently falling back to the parent HEAD.\n' +
      '`dependsOnSessionIds` records read-only stack metadata for the ' +
      'session list; `baseSessionId` is merged into it. It does not order ' +
      'or block execution — the parent session coordinates that itself.\n\n' +
      '## Another daemon\n' +
      'Set `daemon` to the name of a daemon the operator linked, and ' +
      '`workspace` to a workspace on it, to run the sub-session there ' +
      "under that daemon's own runtime. The same approval rules apply. " +
      'To continue a sub-session started here through the same link, ' +
      'include its `sessionId` with the same `daemon` and `workspace`.\n\n' +
      '## Following up\n' +
      'Set `sessionId` to send the prompt to an existing session instead ' +
      "of creating a new one. It keeps that session's context. On this " +
      'daemon you can name any other active session. The destination must ' +
      'support follow-ups and have a compatible approval mode. ' +
      'Also set `workspace` if it is in another workspace.'
    : '## Workspace and isolation\n' +
      'Omit `workspace`, `daemon`, `sessionId`, `isolation: "worktree"`, ' +
      '`baseSessionId`, `baseRef`, and `dependsOnSessionIds` in this session: ' +
      'only new local sub-sessions without worktree isolation are supported here.';

  const description =
    `${firstLine}\n` +
    leadParagraph +
    'Omit `sessionId` to create a fresh session with its own context and ' +
    'transcript. Give a new sub-session a self-contained prompt.\n\n' +
    'ONLY available when running under `qwen serve` (daemon mode); it is ' +
    'not declared at all in plain interactive or headless sessions.\n\n' +
    '## Completion modes\n' +
    '- `first-turn` (default): waits for the turn started by this prompt ' +
    'and returns its result.\n' +
    `${sentModeLine}\n\n` +
    '## Recovery\n' +
    'After a wait timeout or unknown dispatch, check before resending. ' +
    'With a taskId, first use wait_sub_sessions (taskIds: [taskId], timeoutMs: 0); ' +
    'otherwise first check list_sub_sessions. No match does not prove non-dispatch. ' +
    'A sessionId addresses a new follow-up, not a status check.\n\n' +
    workspaceAndTail;

  return {
    alwaysListsWhenToUse: true,
    description,
    notifyOnCompletionParamDescription,
  };
}
