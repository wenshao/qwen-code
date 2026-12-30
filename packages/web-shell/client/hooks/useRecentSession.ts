/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
} from 'react';
import type { DaemonTranscriptBlock } from '@qwen-code/sdk/daemon';
import type { DaemonTranscriptHistory } from '@qwen-code/web-shell/daemon-react-sdk';
import { WEB_SHELL_HISTORICAL_MAX_PAGES } from '../constants/sessions';
import type { DaemonConnectionState } from '../daemon/session/types';
import type {
  SessionReading,
  SessionSnapshot,
} from '../components/session-reading';
import { McpAppGeneratedUiOwnerContext } from '../mcpAppHostContext';
import { useOptionalWorkspaceRuntime } from '../utils/workspace-context';
import { restoreDigest, sessionRestoreScope } from './session-restore';

const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

function estimateBytes(value: unknown, depth = 0): number {
  if (depth > 32) return MAX_SNAPSHOT_BYTES + 1;
  if (typeof value === 'string') return value.length * 2;
  if (!value || typeof value !== 'object') return 16;
  if (value instanceof Blob) return value.size;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer)
    return value.byteLength;
  let bytes = 64;
  for (const key in value) {
    bytes +=
      key.length * 2 +
      estimateBytes((value as Record<string, unknown>)[key], depth + 1);
    if (bytes > MAX_SNAPSHOT_BYTES) break;
  }
  return bytes;
}

export class RecentSessions {
  private entries = new Map<
    string,
    { context: string; snapshot: SessionSnapshot; bytes: number }
  >();

  constructor(readonly scopeId: string | undefined) {}

  get(id: string, context: string) {
    const entry = this.entries.get(id);
    return entry?.context === context ? entry.snapshot : undefined;
  }

  forget(id?: string) {
    if (id === undefined) this.entries.clear();
    else this.entries.delete(id);
  }

  save(id: string, context: string, snapshot: SessionSnapshot) {
    this.entries.delete(id);
    const bytes =
      estimateBytes(snapshot.messages) +
      estimateBytes([...snapshot.position.folds]);
    if (bytes > MAX_SNAPSHOT_BYTES) return;
    this.entries.set(id, { context, snapshot, bytes });
    let total = 0;
    for (const entry of this.entries.values()) total += entry.bytes;
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= 5 && total <= MAX_TOTAL_BYTES) break;
      this.entries.delete(key);
      total -= entry.bytes;
    }
  }
}

function readAnchor(key: string): SessionSnapshot | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      !saved ||
      typeof saved.record !== 'string' ||
      !/^[a-f0-9]{64}$/.test(saved.record) ||
      !Number.isFinite(saved.offset) ||
      Math.abs(saved.offset) > 1_000_000 ||
      !Number.isFinite(saved.height) ||
      saved.height <= 0 ||
      saved.height > 100_000
    )
      return;
    return {
      messages: [],
      position: {
        folds: new Map(),
        anchor: {
          key: '',
          recordDigest: saved.record,
          offset: saved.offset,
          height: saved.height,
        },
      },
    };
  } catch {
    return undefined;
  }
}

function saveAnchor(key: string, snapshot?: SessionSnapshot) {
  const anchor = snapshot?.position.anchor;
  try {
    if (anchor?.recordId) {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          record: restoreDigest(anchor.recordId),
          offset: anchor.offset,
          height: anchor.height,
        }),
      );
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // The in-memory preview remains available.
  }
}

export function useRecentSession(
  connection: DaemonConnectionState,
  blocks: readonly DaemonTranscriptBlock[],
  history: DaemonTranscriptHistory,
) {
  // The provider scopes this identity to the daemon URL, credential and workspace.
  const owner = useContext(McpAppGeneratedUiOwnerContext);
  const scopeId = owner?.scopeId;
  const subscribe = owner?.subscribeInvalidation;
  const cache = useMemo(() => new RecentSessions(scopeId), [scopeId]);
  const { sessionId, workspaceCwd, sessionContext, status, loadingTranscript } =
    connection;
  const runtime = useOptionalWorkspaceRuntime();
  const cwd =
    sessionContext?.kind === 'workspace'
      ? sessionContext.cwd
      : sessionContext
        ? undefined
        : workspaceCwd;
  const scope =
    runtime && sessionId && (cwd || sessionContext?.kind === 'standalone')
      ? sessionRestoreScope(runtime, cwd, sessionId)
      : undefined;
  const key = scope && `qwen.reading:v1:${scope}`;
  const canRestore = !connection.missingSession && (!runtime || !!scope);
  const context = JSON.stringify([sessionContext?.kind, cwd, scope]);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const visit = useMemo(() => {
    if (!cache.scopeId || !sessionId || !canRestore) return undefined;
    const preview =
      cache.get(sessionId, context) ?? (key ? readAnchor(key) : undefined);
    const reading: SessionReading = {
      initial: preview?.position,
      save: (snapshot) => {
        cache.save(sessionId, context, snapshot);
        if (key) saveAnchor(key, snapshot);
      },
    };
    return { reading, preview, pages: 0 };
  }, [cache, context, sessionId, key, canRestore]);

  useLayoutEffect(
    () =>
      subscribe?.((event) => {
        // New session clears the attachment but keeps its persisted history.
        if (
          event.scopeId !== cache.scopeId ||
          event.reason === 'cleared' ||
          event.reason === 'policy'
        ) {
          return;
        }
        cache.forget(event.sessionId);
        if (visit && (!event.sessionId || event.sessionId === sessionId)) {
          // A terminal event can arrive before React unmounts the outgoing list.
          if (key) saveAnchor(key);
          visit.reading.save = undefined;
          visit.preview = undefined;
          refresh();
        }
      }),
    [cache, visit, sessionId, subscribe, key],
  );

  const ready = status === 'connected' && !loadingTranscript;
  const anchor = visit?.preview?.position.anchor;
  const needsHistory =
    ready &&
    visit &&
    (anchor?.recordId || anchor?.recordDigest) &&
    history.hasMore &&
    !history.capacityReached &&
    !history.paginationError &&
    blocks.length > 0 &&
    !blocks.some((block) =>
      block.sourceRecordIds?.some((record) =>
        anchor.recordDigest
          ? restoreDigest(record) === anchor.recordDigest
          : record === anchor.recordId,
      ),
    ) &&
    (history.loading || visit.pages < WEB_SHELL_HISTORICAL_MAX_PAGES);
  useEffect(() => {
    if (!needsHistory || history.loading || !visit) return;
    visit.pages++;
    void history.loadMore({ restorePosition: true }).catch(() => undefined);
  }, [history, needsHistory, visit]);

  const showPreview = !ready || needsHistory;
  useLayoutEffect(() => {
    if (!visit?.preview || !sessionId) return;
    if (showPreview) {
      cache.save(sessionId, context, visit.preview);
    } else {
      cache.forget(sessionId);
      visit.preview = undefined;
      visit.reading.initial = undefined;
    }
  }, [cache, context, sessionId, showPreview, visit]);

  return {
    reading: ready && blocks.length ? visit?.reading : undefined,
    preview: showPreview ? visit?.preview : undefined,
  };
}
