/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { createInboxSkillDraft, InboxSkillDraftError } from './skill-draft.js';
import type { InboxExperienceEntry } from './experience-store.js';

const entry: InboxExperienceEntry = {
  id: 'exp-1',
  workspaceId: 'ws-a',
  eventKinds: ['pr_attention'],
  prSignals: ['failingCi', 'conflict'],
  title: 'Retry transient CI failures',
  guidance: 'Wait for a fresh check before escalating.',
  evidenceEpisodeIds: ['episode-secret', 'summary-secret'],
  status: 'active',
  createdAt: 1,
  updatedAt: 2,
};

describe('createInboxSkillDraft', () => {
  it('generates a bounded review-only SKILL.md without evidence or event summaries', () => {
    const draft = createInboxSkillDraft(entry);

    expect(draft.filename).toBe('SKILL.md');
    expect(draft.content).toContain('name: inbox-pr-attention');
    expect(draft.content).toContain('Workspace: `ws-a`');
    expect(draft.content).toContain('PR signals: `failingCi`, `conflict`');
    expect(draft.content).toContain(entry.guidance);
    expect(draft.content).toContain('# Verification');
    expect(draft.content).toContain('# Stop conditions');
    expect(draft.content).not.toContain('episode-secret');
    expect(draft.content).not.toContain('summary-secret');
    expect(draft.content).not.toContain('evidenceEpisodeIds');
    expect(draft.content).not.toContain('Authorization');
    expect(draft.content).not.toContain('token');
    expect(draft.content).not.toContain('install automatically');
  });

  it.each([{ status: 'stale' as const }, { status: 'disabled' as const }])(
    'rejects %s experiences',
    ({ status }) => {
      expect(() => createInboxSkillDraft({ ...entry, status })).toThrow(
        InboxSkillDraftError,
      );
    },
  );

  it.each([
    'guidance\u0000hidden',
    'Authorization: Bearer abcdefgh',
    'Token abcdefgh',
    'api_key=abcdefghi',
    'https://user:password@example.com/repo',
    '-----BEGIN PRIVATE KEY-----',
  ])('rejects unsafe guidance or metadata: %s', (value) => {
    expect(() => createInboxSkillDraft({ ...entry, guidance: value })).toThrow(
      InboxSkillDraftError,
    );
  });

  it('escapes Markdown inline-code delimiters and rejects unsafe metadata', () => {
    const draft = createInboxSkillDraft({
      ...entry,
      workspaceId: 'ws`a',
      eventKinds: ['pr_attention'],
    });
    expect(draft.content).toContain('Workspace: `` ws`a ``');

    expect(() =>
      createInboxSkillDraft({ ...entry, workspaceId: 'ws\u0007a' }),
    ).toThrow(InboxSkillDraftError);
    expect(() =>
      createInboxSkillDraft({ ...entry, title: 'Use token=abcdefgh' }),
    ).toThrow(InboxSkillDraftError);
  });
});
