/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import type {
  DaemonClient,
  DaemonWorkspaceCapability,
} from '@qwen-code/sdk/daemon';
import type { DaemonConnectionState } from '../../daemon/session/types';
import { isSessionCatalogDeleted } from '../../session-catalog/session-catalog-store';
import { isPermanentlyMissingSessionError } from './SessionTreeControls';

interface SessionVisit {
  sessionId: string;
  workspaceCwd?: string;
}

interface History {
  client: DaemonClient;
  entries: SessionVisit[];
  cursor: number;
  pending?: SessionVisit;
}

function matches(entry: SessionVisit | undefined, visit: SessionVisit) {
  return (
    entry?.sessionId === visit.sessionId &&
    entry.workspaceCwd === visit.workspaceCwd
  );
}

export function useVisitNavigation(
  client: DaemonClient,
  connection: Pick<
    DaemonConnectionState,
    'status' | 'error' | 'sessionId' | 'workspaceCwd' | 'sessionContext'
  >,
  options: {
    active: boolean;
    workspaces: readonly DaemonWorkspaceCapability[];
    primaryWorkspaceCwd?: string;
    onWorkspace: (id: string, cwd: string) => Promise<void> | void;
    onStandalone?: (id: string) => Promise<void> | void;
    onNavigate: () => void;
    onError: (error: unknown) => void;
  },
) {
  const [history, setHistory] = useState<History>({
    client,
    entries: [],
    cursor: -1,
  });
  const { entries, cursor, pending } = history;
  const request = useRef<SessionVisit | undefined>(undefined);
  useEffect(() => {
    request.current = pending;
    return () => {
      request.current = undefined;
    };
  }, [pending]);
  const context = connection.sessionContext;
  const workspaceCwd =
    context?.kind === 'workspace'
      ? context.cwd
      : context
        ? undefined
        : connection.workspaceCwd || options.primaryWorkspaceCwd;
  const allowed = (cwd?: string) =>
    cwd === undefined
      ? Boolean(options.onStandalone)
      : options.workspaces.some(
          (ws) => ws.trusted && ws.cwd === cwd && ws.kind !== 'live',
        );
  const ready =
    options.active && connection.status === 'connected' && !connection.error;
  const sessionId =
    ready &&
    (workspaceCwd || context?.kind === 'standalone') &&
    allowed(workspaceCwd)
      ? connection.sessionId
      : undefined;

  useEffect(() => {
    setHistory((previous) => {
      if (previous.client !== client)
        return { client, entries: [], cursor: -1 };
      if (previous.pending && connection.error)
        return { ...previous, pending: undefined };
      return previous;
    });
    const record = () => {
      if (
        !sessionId ||
        document.hidden ||
        isSessionCatalogDeleted(client, sessionId, workspaceCwd)
      )
        return;
      const visit = { sessionId, workspaceCwd };
      setHistory((previous) => {
        if (matches(previous.entries[previous.cursor], visit)) return previous;
        if (previous.pending && matches(previous.pending, visit)) {
          return {
            client,
            entries: previous.entries,
            cursor: previous.entries.indexOf(previous.pending),
          };
        }
        const next = [
          ...previous.entries.slice(0, previous.cursor + 1),
          visit,
        ].slice(-50);
        return { client, entries: next, cursor: next.length - 1 };
      });
    };
    record();
    document.addEventListener('visibilitychange', record);
    return () => document.removeEventListener('visibilitychange', record);
  }, [client, connection.error, sessionId, workspaceCwd]);

  function action(step: number) {
    if (client !== history.client || !ready || pending || !sessionId) return;
    for (let i = cursor + step; i >= 0 && i < entries.length; i += step) {
      const visit = entries[i];
      if (
        !allowed(visit.workspaceCwd) ||
        matches(entries[cursor], visit) ||
        isSessionCatalogDeleted(client, visit.sessionId, visit.workspaceCwd)
      )
        continue;
      return async () => {
        if (
          document.hidden ||
          isSessionCatalogDeleted(client, visit.sessionId, visit.workspaceCwd)
        )
          return;
        if (request.current) return;
        request.current = visit;
        setHistory({ ...history, pending: visit });
        try {
          options.onNavigate();
          if (visit.workspaceCwd === undefined)
            await options.onStandalone?.(visit.sessionId);
          else await options.onWorkspace(visit.sessionId, visit.workspaceCwd);
        } catch (error) {
          if (request.current !== visit) return;
          request.current = undefined;
          setHistory((previous) => {
            if (previous.pending !== visit) return previous;
            if (!isPermanentlyMissingSessionError(error)) return history;
            const remaining = entries.filter((item) => !matches(item, visit));
            return {
              client,
              entries: remaining,
              cursor: remaining.indexOf(entries[cursor]),
            };
          });
          options.onError(error);
        }
      };
    }
    return;
  }
  return {
    visible: history.client === client && entries.length > 1,
    back: action(-1),
    forward: action(1),
  };
}
