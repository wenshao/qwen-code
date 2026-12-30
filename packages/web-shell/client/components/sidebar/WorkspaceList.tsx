/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DragEvent, ReactNode } from 'react';
import { useI18n } from '../../i18n';
import { SidebarSectionHeader } from './SidebarSectionHeader';
import { reorderWorkspace } from './workspaceOrder';
import styles from './WebShellSidebar.module.css';

export function WorkspaceList({
  quietCount,
  expanded,
  onExpandedChange,
  children,
}: {
  quietCount: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      className={styles.workspaceList}
      onDragEnterCapture={(event) => {
        if (
          quietCount &&
          event.dataTransfer.types?.includes('application/x-qwen-session-move')
        ) {
          onExpandedChange(true);
        }
      }}
    >
      {children}
      {quietCount > 0 && (
        <SidebarSectionHeader
          label={t('sidebar.otherWorkspaces', { count: quietCount })}
          expanded={expanded}
          onToggle={() => onExpandedChange(!expanded)}
        />
      )}
    </div>
  );
}

export interface WorkspaceDrag {
  cwd: string;
  targetCwd?: string;
  after: boolean;
}

function isAfterMidpoint(event: DragEvent<HTMLDivElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientY > bounds.top + bounds.height / 2;
}

export function WorkspaceListItem({
  cwd,
  hidden,
  drag,
  setDrag,
  canReorder,
  workspaces,
  saveOrder,
  children,
}: {
  cwd: string;
  hidden?: boolean;
  drag: WorkspaceDrag | null;
  setDrag: (drag: WorkspaceDrag | null) => void;
  canReorder: boolean;
  workspaces: readonly { cwd: string }[];
  saveOrder: (order: string[]) => Promise<void>;
  children: ReactNode;
}) {
  return (
    <div
      data-sidebar-workspace={cwd}
      hidden={hidden}
      className={
        drag && drag.cwd !== cwd && drag.targetCwd === cwd
          ? drag.after
            ? styles.workspaceDropAfter
            : styles.workspaceDropBefore
          : ''
      }
      onDragOver={(event) => {
        if (!drag || !canReorder) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const after = isAfterMidpoint(event);
        if (drag.targetCwd !== cwd || drag.after !== after) {
          setDrag({ ...drag, targetCwd: cwd, after });
        }
      }}
      onDragLeave={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        ) {
          return;
        }
        if (drag?.targetCwd !== cwd) return;
        setDrag({ ...drag, targetCwd: undefined });
      }}
      onDrop={(event) => {
        if (!drag || !canReorder) return;
        event.preventDefault();
        const next = reorderWorkspace(
          workspaces.map((entry) => entry.cwd),
          drag.cwd,
          cwd,
          isAfterMidpoint(event),
        );
        if (next) void saveOrder(next);
        setDrag(null);
      }}
    >
      {children}
    </div>
  );
}
