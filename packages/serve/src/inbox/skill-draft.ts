/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import type { InboxExperienceEntry } from './experience-store.js';

export const INBOX_SKILL_DRAFT_FILENAME = 'SKILL.md';

const CONTROL_CHAR_RE = /\p{Cc}/u;
const SENSITIVE_TEXT_RE =
  /(?:\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|\b(?:bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{8,}|\b(?:access[_ -]?key|api[_ -]?key|client[_ -]?secret|password|passwd|secret|token)\s*[:=]\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9_]{8,}\b|\bgithub_pat_[A-Za-z0-9_]{8,}\b|\bsk-[A-Za-z0-9]{8,}\b|(?:https?|ssh):\/\/[^\s/:@]+:[^\s/@]+@)/iu;

export class InboxSkillDraftError extends Error {
  readonly status = 400 as const;

  constructor() {
    super('Inbox skill draft contains unsafe text');
  }
}

export interface InboxSkillDraft {
  filename: typeof INBOX_SKILL_DRAFT_FILENAME;
  content: string;
}

function assertSafeText(value: string): void {
  if (CONTROL_CHAR_RE.test(value) || SENSITIVE_TEXT_RE.test(value)) {
    throw new InboxSkillDraftError();
  }
}

function markdownQuote(value: string): string {
  return value
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

function inlineCode(value: string): string {
  const runs = value.match(/`+/g) ?? [];
  const longestRun = runs.reduce(
    (longest, run) => Math.max(longest, run.length),
    0,
  );
  const fence = '`'.repeat(longestRun + 1);
  return longestRun === 0
    ? `${fence}${value}${fence}`
    : `${fence} ${value} ${fence}`;
}

function list(values: readonly string[]): string {
  return values.map(inlineCode).join(', ');
}

export function createInboxSkillDraft(
  entry: InboxExperienceEntry,
): InboxSkillDraft {
  if (entry.status !== 'active') throw new InboxSkillDraftError();

  const values = [
    entry.workspaceId,
    entry.title,
    entry.guidance,
    ...entry.eventKinds,
    ...(entry.prSignals ?? []),
  ];
  values.forEach(assertSafeText);

  const name = `inbox-${entry.eventKinds.map((kind) => kind.replaceAll('_', '-')).join('-')}`;
  const conditions = entry.prSignals?.length
    ? ` with PR signals ${list(entry.prSignals)}`
    : '';
  const description = `Review Inbox events ${list(entry.eventKinds)}${conditions} in the designated workspace.`;

  assertSafeText(name);
  assertSafeText(description);

  return {
    filename: INBOX_SKILL_DRAFT_FILENAME,
    content: `---
name: ${name}
description: ${description}
---

# Scope

- Workspace: ${inlineCode(entry.workspaceId)}
- Event kinds: ${list(entry.eventKinds)}
${entry.prSignals?.length ? `- PR signals: ${list(entry.prSignals)}\n` : ''}

# User guidance

## ${entry.title}

${markdownQuote(entry.guidance)}

# Verification

- Re-check the current event and PR conditions with fresh evidence.
- Confirm the resulting work is complete and belongs to the selected workspace.

# Stop conditions

- Stop when the workspace, event, PR condition, ownership, or fresh state does not match this scope.
- Stop on ambiguity or conflict; do not duplicate an active task.
- Do not write, install, enable, or broaden this guidance automatically.
`,
  };
}
