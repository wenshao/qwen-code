/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { Config, LocalSubSessionPolicy } from '../config/config.js';
import { CreateSubSessionTool } from './create-sub-session.js';

function makeTool(options: {
  sourceType?: string;
  policy?: LocalSubSessionPolicy;
  chatRecording?: boolean;
}) {
  const config = {
    getSessionSourceType: () => options.sourceType,
    getLocalSubSessionPolicy: () => options.policy,
    getChatRecordingService: () =>
      options.chatRecording === false ? undefined : {},
  } as unknown as Config;
  return new CreateSubSessionTool(config);
}

describe('CreateSubSessionTool capability-aligned descriptions', () => {
  it('suppresses deferred catalog advertisement and nesting encouragement when nesting depth cap is reached', () => {
    const tool = makeTool({
      sourceType: 'sub_session',
      policy: { remainingDepth: 0, worktreeIsolation: true },
    });
    const firstLine = tool.description.split('\n')[0]!;

    expect(tool.alwaysListsWhenToUse).toBe(false);
    expect(firstLine.length).toBeLessThanOrEqual(160);
    expect(firstLine).not.toContain('Prefer create_sub_session');
    expect(tool.description).toContain('nesting depth cap');
    expect(tool.description).not.toContain('prefer `isolation: "worktree"`');
    expect(tool.description).not.toContain('## Stacked worktrees');
    expect(tool.description).not.toContain('## Following up');
    expect(tool.description).not.toContain('## Another daemon');
    const notifySchema = (
      tool.schema.parametersJsonSchema as {
        properties: { notifyOnCompletion: { description: string } };
      }
    ).properties.notifyOnCompletion.description;
    expect(notifySchema).toContain('nesting depth cap');
  });

  it('keeps catalog advertisement when a sub-session still has remaining depth', () => {
    const tool = makeTool({
      sourceType: 'sub_session',
      policy: { remainingDepth: 1, worktreeIsolation: true },
    });
    const firstLine = tool.description.split('\n')[0]!;

    expect(tool.alwaysListsWhenToUse).toBe(true);
    expect(firstLine.length).toBeLessThanOrEqual(160);
    expect(firstLine).toContain('Prefer create_sub_session');
    expect(firstLine).toContain('stacked worktrees');
  });

  it('omits worktree and stacking recommendations in standalone sessions', () => {
    const tool = makeTool({
      sourceType: 'standalone',
      policy: { remainingDepth: 1, worktreeIsolation: false },
    });
    const firstLine = tool.description.split('\n')[0]!;

    expect(tool.alwaysListsWhenToUse).toBe(true);
    expect(firstLine.length).toBeLessThanOrEqual(160);
    expect(firstLine).toContain('Prefer create_sub_session');
    expect(firstLine).toContain('Omit worktree isolation');
    expect(tool.description).toContain(
      'only new local sub-sessions without worktree isolation are supported here',
    );
    expect(tool.description).not.toContain('## Stacked worktrees');
    expect(tool.description).not.toContain('## Following up');
    expect(tool.description).not.toContain('## Another daemon');
    expect(tool.description).not.toContain('prefer `isolation: "worktree"`');
  });

  it('recommends completion: "first-turn" and warns against notifyOnCompletion when chat recording is off', () => {
    const tool = makeTool({
      policy: { remainingDepth: 1, worktreeIsolation: true },
      chatRecording: false,
    });
    const firstLine = tool.description.split('\n')[0]!;
    const notifySchema = (
      tool.schema.parametersJsonSchema as {
        properties: { notifyOnCompletion: { description: string } };
      }
    ).properties.notifyOnCompletion.description;

    expect(tool.alwaysListsWhenToUse).toBe(true);
    expect(firstLine.length).toBeLessThanOrEqual(160);
    expect(firstLine).toContain('first-turn');
    expect(tool.description).toContain('do not set `notifyOnCompletion: true`');
    expect(tool.description).toContain('do not use `sent` for follow-ups');
    expect(tool.description).not.toContain(
      'when you follow one up, you are told',
    );
    expect(tool.description).not.toContain(
      'set `notifyOnCompletion: true` to be told',
    );
    expect(notifySchema).toContain('Unavailable in this session');
  });

  it('combines standalone and chatRecording-off constraints cleanly', () => {
    const tool = makeTool({
      sourceType: 'standalone',
      policy: { remainingDepth: 1, worktreeIsolation: false },
      chatRecording: false,
    });
    const firstLine = tool.description.split('\n')[0]!;

    expect(tool.alwaysListsWhenToUse).toBe(true);
    expect(firstLine.length).toBeLessThanOrEqual(160);
    expect(firstLine).toContain('first-turn');
    expect(firstLine).toContain('Omit worktree isolation');
    expect(tool.description).not.toContain('## Stacked worktrees');
    expect(tool.description).toContain('do not set `notifyOnCompletion: true`');
    expect(tool.description).not.toContain('follow-ups and cross-workspace');
  });
});
