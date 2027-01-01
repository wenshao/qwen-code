/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AcpSessionBridge } from '@qwen-code/acp-bridge';
import { SessionNotFoundError } from '@qwen-code/acp-bridge/bridgeErrors';
import {
  STANDALONE_SESSION_SOURCE_TYPE,
  SUB_SESSION_SOURCE_TYPE,
} from '@qwen-code/acp-bridge/sessionSource';
import { SessionService } from '@qwen-code/qwen-code-core/services/sessionService.js';
import { resolveSubSessionPromptCapabilities } from './sub-session-depth.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

function makeBridge(
  summaries: Record<
    string,
    { sessionId: string; parentSessionId?: string; sourceType?: string }
  >,
): AcpSessionBridge {
  return {
    getSessionSummary: (id: string) => {
      const hit = summaries[id];
      if (!hit) throw new SessionNotFoundError(id);
      return hit;
    },
  } as unknown as AcpSessionBridge;
}

describe('resolveSubSessionPromptCapabilities', () => {
  it('computes remainingDepth across default and deeper maxDepth limits', async () => {
    const bridge = makeBridge({
      root: { sessionId: 'root', sourceType: 'default' },
      child1: {
        sessionId: 'child1',
        parentSessionId: 'root',
        sourceType: SUB_SESSION_SOURCE_TYPE,
      },
    });
    const ctx = {
      bridge,
      spawnedParents: new Map<string, string | null>(),
      boundWorkspace: '/tmp/workspace',
      signal: new AbortController().signal,
    };

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { sourceType: 'default' },
        { maxDepth: 1, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 1, worktreeIsolation: true });

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { parentSessionId: 'root', sourceType: SUB_SESSION_SOURCE_TYPE },
        { maxDepth: 1, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { parentSessionId: 'root', sourceType: SUB_SESSION_SOURCE_TYPE },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 1, worktreeIsolation: true });

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { parentSessionId: 'child1', sourceType: SUB_SESSION_SOURCE_TYPE },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });
  });

  it('disables worktreeIsolation for standalone sessions and isolated workspaces', async () => {
    const bridge = makeBridge({
      standaloneRoot: {
        sessionId: 'standaloneRoot',
        sourceType: STANDALONE_SESSION_SOURCE_TYPE,
      },
    });
    const ctx = {
      bridge,
      spawnedParents: new Map<string, string | null>(),
      boundWorkspace: '/tmp/workspace',
      signal: new AbortController().signal,
    };

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { sourceType: STANDALONE_SESSION_SOURCE_TYPE },
        { maxDepth: 1, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 1, worktreeIsolation: false });

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        {
          parentSessionId: 'standaloneRoot',
          sourceType: STANDALONE_SESSION_SOURCE_TYPE,
        },
        { maxDepth: 1, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: false });

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { sourceType: 'default' },
        { maxDepth: 1, isolatedWorkspace: true },
      ),
    ).toEqual({ remainingDepth: 1, worktreeIsolation: false });
  });

  it('resolves persisted parentSessionId from disk on cold restore of a sub-session', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'qwen-depth-'));
    tempDirs.push(tmp);
    const workspace = path.join(tmp, 'repo');
    const runtimeBaseDir = path.join(tmp, 'runtime');
    await fs.mkdir(workspace, { recursive: true });
    const chatsDir = new SessionService(workspace, {
      runtimeBaseDir,
    }).getChatsDirForArchiveState('active');
    await fs.mkdir(chatsDir, { recursive: true });
    const rootId = '11111111-1111-4111-8111-111111111111';
    const childId = '22222222-2222-4222-8222-222222222222';
    await fs.writeFile(
      path.join(chatsDir, `${rootId}.jsonl`),
      `${JSON.stringify({ uuid: 'u1', parentUuid: null, sessionId: rootId, timestamp: new Date().toISOString(), type: 'user', cwd: workspace, version: '0.35.1', message: { role: 'user', parts: [{ text: 'hi' }] } })}\n`,
    );
    await fs.writeFile(
      path.join(chatsDir, `${childId}.jsonl`),
      `${JSON.stringify({ uuid: 'u2', parentUuid: null, sessionId: childId, timestamp: new Date().toISOString(), type: 'system', subtype: 'parent_session', cwd: workspace, version: '0.35.1', systemPayload: { parentSessionId: rootId } })}\n` +
        `${JSON.stringify({ uuid: 'u3', parentUuid: 'u2', sessionId: childId, timestamp: new Date().toISOString(), type: 'system', subtype: 'session_source', cwd: workspace, version: '0.35.1', systemPayload: { sourceType: SUB_SESSION_SOURCE_TYPE } })}\n`,
    );

    const ctx = {
      bridge: makeBridge({}),
      spawnedParents: new Map<string, string | null>(),
      boundWorkspace: workspace,
      runtimeBaseDir,
      signal: new AbortController().signal,
    };

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { sessionId: childId },
        { maxDepth: 1, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });

    expect(
      await resolveSubSessionPromptCapabilities(
        ctx,
        { sessionId: childId },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 1, worktreeIsolation: true });
  });

  it('forwards custom worktreeRoot when resolving cold-restored worktree sub-sessions', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'qwen-depth-wt-'));
    tempDirs.push(tmp);
    const workspace = path.join(tmp, 'repo');
    const customWorktreeRoot = '.custom-worktrees';
    const worktreeCwd = path.join(workspace, customWorktreeRoot, 'wt-a');
    const runtimeBaseDir = path.join(tmp, 'runtime');
    await fs.mkdir(workspace, { recursive: true });
    await fs.mkdir(worktreeCwd, { recursive: true });
    const chatsDir = new SessionService(workspace, {
      runtimeBaseDir,
      worktreeRoot: customWorktreeRoot,
    }).getChatsDirForArchiveState('active');
    await fs.mkdir(chatsDir, { recursive: true });
    const rootId = '44444444-4444-4444-8444-444444444444';
    const childId = '55555555-5555-4555-8555-555555555555';
    await fs.writeFile(
      path.join(chatsDir, `${rootId}.jsonl`),
      `${JSON.stringify({ uuid: 'u1', parentUuid: null, sessionId: rootId, timestamp: new Date().toISOString(), type: 'user', cwd: workspace, version: '0.35.1', message: { role: 'user', parts: [{ text: 'hi' }] } })}\n`,
    );
    await fs.writeFile(
      path.join(chatsDir, `${childId}.jsonl`),
      `${JSON.stringify({ uuid: 'u2', parentUuid: null, sessionId: childId, timestamp: new Date().toISOString(), type: 'system', subtype: 'parent_session', cwd: worktreeCwd, version: '0.35.1', systemPayload: { parentSessionId: rootId } })}\n` +
        `${JSON.stringify({ uuid: 'u3', parentUuid: 'u2', sessionId: childId, timestamp: new Date().toISOString(), type: 'system', subtype: 'session_source', cwd: worktreeCwd, version: '0.35.1', systemPayload: { sourceType: SUB_SESSION_SOURCE_TYPE } })}\n`,
    );

    const baseCtx = {
      bridge: makeBridge({}),
      spawnedParents: new Map<string, string | null>(),
      boundWorkspace: workspace,
      runtimeBaseDir,
      signal: new AbortController().signal,
    };

    expect(
      await resolveSubSessionPromptCapabilities(
        baseCtx,
        { sessionId: childId },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });

    expect(
      await resolveSubSessionPromptCapabilities(
        { ...baseCtx, worktreeRoot: customWorktreeRoot },
        { sessionId: childId },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 1, worktreeIsolation: true });
  });

  it('defaults conservatively to remainingDepth 0 when bridge is unavailable, aborted, remote-linked, or cold metadata is unreadable', async () => {
    expect(
      await resolveSubSessionPromptCapabilities(
        undefined,
        { sourceType: 'default' },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });

    const aborted = new AbortController();
    aborted.abort();
    expect(
      await resolveSubSessionPromptCapabilities(
        {
          bridge: makeBridge({}),
          spawnedParents: new Map<string, string | null>(),
          boundWorkspace: '/tmp/workspace',
          signal: aborted.signal,
        },
        { sourceType: 'default' },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });

    const liveCtx = {
      bridge: makeBridge({}),
      spawnedParents: new Map<string, string | null>(),
      boundWorkspace: '/tmp/workspace',
      signal: new AbortController().signal,
    };
    expect(
      await resolveSubSessionPromptCapabilities(
        liveCtx,
        { parentSessionId: 'daemon-link:grant:remote', sourceType: 'default' },
        { maxDepth: 3, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });

    const missingId = '33333333-3333-4333-8333-333333333333';
    expect(
      await resolveSubSessionPromptCapabilities(
        liveCtx,
        { sessionId: missingId },
        { maxDepth: 2, isolatedWorkspace: false },
      ),
    ).toEqual({ remainingDepth: 0, worktreeIsolation: true });
  });
});
