/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import type {
  DaemonClient,
  DaemonWorkspaceCapability,
} from '@qwen-code/sdk/daemon';
import type { DaemonConnectionState } from '../../daemon/session/types';
import { daemonRestoreScope, restoreDigest } from '../../hooks/session-restore';

function loadVisits(key?: string): string[] {
  if (!key) return [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      Array.isArray(saved) &&
      saved.length <= 6 &&
      saved.every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))
    )
      return [...new Set<string>(saved)];
  } catch {
    return [];
  }
  return [];
}

export function useSessionVisits(
  client: DaemonClient,
  connection: Pick<
    DaemonConnectionState,
    | 'status'
    | 'error'
    | 'sessionId'
    | 'workspaceCwd'
    | 'sessionContext'
    | 'missingSession'
  >,
  scope: {
    active: boolean;
    workspaces: readonly DaemonWorkspaceCapability[];
    primaryWorkspaceCwd?: string;
    includeStandalone: boolean;
    daemon?: { baseUrl: string; token?: string };
  },
) {
  const key =
    scope.daemon &&
    `qwen.sidebar.visits:v1:${daemonRestoreScope(scope.daemon)}`;
  const initial = useMemo(
    () => ({ client, key, visits: loadVisits(key) }),
    [client, key],
  );
  const [history, setHistory] = useState(initial);
  const context = connection.sessionContext;
  const workspaceCwd =
    context?.kind === 'workspace'
      ? context.cwd
      : context
        ? undefined
        : connection.workspaceCwd || scope.primaryWorkspaceCwd;
  const allowed =
    context?.kind === 'standalone'
      ? scope.includeStandalone
      : scope.workspaces.some((ws) => ws.trusted && ws.cwd === workspaceCwd);
  const id =
    scope.active &&
    allowed &&
    connection.status === 'connected' &&
    !connection.error &&
    !connection.missingSession &&
    connection.sessionId
      ? restoreDigest(workspaceCwd, connection.sessionId)
      : undefined;
  useEffect(() => {
    const record = () => {
      setHistory((previous) => {
        const current =
          previous.client === client && previous.key === key
            ? previous
            : initial;
        if (!id || document.hidden || current.visits[0] === id) return current;
        return {
          client,
          key,
          visits: [id, ...current.visits.filter((item) => item !== id)].slice(
            0,
            6,
          ),
        };
      });
    };
    record();
    document.addEventListener('visibilitychange', record);
    return () => document.removeEventListener('visibilitychange', record);
  }, [client, id, initial, key]);
  useEffect(() => {
    if (!history.key || !history.visits.length) return;
    try {
      sessionStorage.setItem(history.key, JSON.stringify(history.visits));
    } catch {
      // Storage can be disabled; foreground visits still work in memory.
    }
  }, [history]);
  return history.client === client && history.key === key
    ? history.visits
    : initial.visits;
}
