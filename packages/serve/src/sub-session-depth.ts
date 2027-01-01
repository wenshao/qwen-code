/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AcpSessionBridge } from '@qwen-code/acp-bridge';
import { SessionNotFoundError } from '@qwen-code/acp-bridge/bridgeErrors';
import {
  isReservedStandaloneSessionSourceType,
  SUB_SESSION_SOURCE_TYPE,
} from '@qwen-code/acp-bridge/sessionSource';
import { SessionService } from '@qwen-code/qwen-code-core/services/sessionService.js';
import { isValidSessionId } from './support/config/session-id.js';

export interface SubSessionDepthInput {
  sessionId?: string;
  parentSessionId?: string;
  sourceType?: string;
}

export interface SubSessionDepthContext {
  bridge: AcpSessionBridge;
  spawnedParents: ReadonlyMap<string, string | null>;
  boundWorkspace: string;
  runtimeBaseDir?: string;
  worktreeRoot?: string;
  signal: AbortSignal;
}

function makeSessionService(ctx: SubSessionDepthContext): SessionService {
  return new SessionService(ctx.boundWorkspace, {
    runtimeBaseDir: ctx.runtimeBaseDir,
    ...(ctx.worktreeRoot !== undefined
      ? { worktreeRoot: ctx.worktreeRoot }
      : {}),
  });
}

export async function resolveSubSessionNestingDepth(
  ctx: SubSessionDepthContext,
  session: SubSessionDepthInput,
  limit: number,
): Promise<number | 'unavailable'> {
  let current = session;
  for (let depth = 0; ; depth++) {
    const parent =
      current.sessionId !== undefined &&
      ctx.spawnedParents.has(current.sessionId)
        ? ctx.spawnedParents.get(current.sessionId)
        : current.parentSessionId;
    if (parent === undefined) {
      return current.sourceType === SUB_SESSION_SOURCE_TYPE
        ? 'unavailable'
        : depth;
    }
    if (depth + 1 >= limit) return limit;
    if (!parent || parent.startsWith('daemon-link:')) return 'unavailable';
    try {
      current = ctx.bridge.getSessionSummary(parent);
    } catch (error) {
      if (!(error instanceof SessionNotFoundError)) throw error;
      if (!isValidSessionId(parent)) return 'unavailable';
      const stored = await makeSessionService(
        ctx,
      ).readCreationMetadataIfReadable(parent, 'active');
      if (!stored || ctx.signal.aborted) return 'unavailable';
      current = { sessionId: parent, ...stored };
    }
  }
}

export async function resolveSubSessionPromptCapabilities(
  ctx: SubSessionDepthContext | undefined,
  session: SubSessionDepthInput,
  options: { maxDepth: number; isolatedWorkspace: boolean },
): Promise<{ remainingDepth: number; worktreeIsolation: boolean }> {
  const worktreeAllowed = (sourceType: string | undefined) =>
    !(
      options.isolatedWorkspace ||
      isReservedStandaloneSessionSourceType(sourceType)
    );

  if (!ctx || ctx.signal.aborted) {
    return {
      remainingDepth: 0,
      worktreeIsolation: worktreeAllowed(session.sourceType),
    };
  }

  let entry = session;
  // Cold/live restore supplies sessionId without parentSessionId: look up live
  // summary first, then durable creation metadata. Fail closed (remainingDepth
  // 0) if the metadata cannot be read so an unreadable transcript never opens
  // nesting past the cap or overrides the child's local fallback.
  if (
    entry.sessionId !== undefined &&
    entry.parentSessionId === undefined &&
    !ctx.spawnedParents.has(entry.sessionId)
  ) {
    let resolved: { parentSessionId?: string; sourceType?: string } | undefined;
    try {
      resolved = ctx.bridge.getSessionSummary(entry.sessionId);
    } catch (error) {
      if (!(error instanceof SessionNotFoundError)) throw error;
    }
    if (!resolved) {
      if (!isValidSessionId(entry.sessionId)) {
        return {
          remainingDepth: 0,
          worktreeIsolation: worktreeAllowed(entry.sourceType),
        };
      }
      resolved = await makeSessionService(ctx).readCreationMetadataIfReadable(
        entry.sessionId,
        'active',
      );
      if (!resolved || ctx.signal.aborted) {
        return {
          remainingDepth: 0,
          worktreeIsolation: worktreeAllowed(entry.sourceType),
        };
      }
    }
    entry = {
      ...entry,
      ...(resolved.parentSessionId !== undefined
        ? { parentSessionId: resolved.parentSessionId }
        : {}),
      ...(entry.sourceType === undefined && resolved.sourceType !== undefined
        ? { sourceType: resolved.sourceType }
        : {}),
    };
  }

  const depth = await resolveSubSessionNestingDepth(
    ctx,
    entry,
    options.maxDepth,
  );
  if (ctx.signal.aborted) {
    return {
      remainingDepth: 0,
      worktreeIsolation: worktreeAllowed(entry.sourceType),
    };
  }
  const remainingDepth =
    depth === 'unavailable' ? 0 : Math.max(0, options.maxDepth - depth);
  return {
    remainingDepth,
    worktreeIsolation: worktreeAllowed(entry.sourceType),
  };
}
