// @vitest-environment jsdom
/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n';
import { WebShellPortalRootContext } from '../../portalRoot';
import {
  ManagedStandaloneWorkspaceBinding,
  useManagedSessionHeaderWorkspaceDisplay,
} from './ManagedSessionWorkspaceBadges';
import {
  PersonalWorkerCatalogContext,
  type PersonalWorkerCatalogValue,
} from './compute-nodes/PersonalWorkerCatalogProvider';
import { resolvePersonalWorkerWorkspaceMeta } from './compute-nodes/personal-worker-workspace-meta';
import {
  makePersonalWorkspace,
  makeWorkerNode,
} from './compute-nodes/personal-worker-test-fixtures';
import type {
  PersonalWorkspaceRecord,
  WorkerGatewayNode,
} from './compute-nodes/worker-gateway-client';
import type { ManagedAgentSessionSummary } from './managed-agent-provider';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function makeCatalog({
  nodes = [],
  workspaces = [],
  supported = true,
  hasPersonalWorkerContext,
}: {
  nodes?: readonly WorkerGatewayNode[];
  workspaces?: readonly PersonalWorkspaceRecord[];
  supported?: boolean;
  hasPersonalWorkerContext?: boolean;
} = {}): PersonalWorkerCatalogValue {
  return {
    active: true,
    supported,
    loading: false,
    error: null,
    nodes,
    workspaces,
    hasPersonalWorkerContext:
      hasPersonalWorkerContext ??
      (supported && (nodes.length > 0 || workspaces.length > 0)),
    getWorkspaceMeta: (id) =>
      resolvePersonalWorkerWorkspaceMeta(id, workspaces, nodes),
    client: null,
    refresh: vi.fn(),
    notifyWorkspaceBound: vi.fn(),
  };
}

function makeSummary(workspaceId: string): ManagedAgentSessionSummary {
  return {
    sessionId: 'sess-1',
    title: 'Session sess-1',
    workspace: {
      workspaceId,
      cwdRelative: 'core',
      state: 'ready',
      contextRevision: 1,
    },
    createdAt: 1,
    admittedAt: 1,
    updatedAt: 1,
    phase: 'completed',
    runtimeReady: true,
    runtimeState: 'ready',
    capabilities: { canSend: true, canCancel: false, workspaceTurns: true },
  };
}

function HeaderDisplayHarness({
  summary,
  workspaceLabelMap,
}: {
  readonly summary: ManagedAgentSessionSummary;
  readonly workspaceLabelMap: ReadonlyMap<string, string>;
}) {
  const display = useManagedSessionHeaderWorkspaceDisplay({
    summary,
    workspaceLabelMap,
    showManagedSessionHeader: true,
  });
  return <div data-testid="header-location">{display.location}</div>;
}

describe('ManagedSessionWorkspaceBadges worker-context predicate', () => {
  let host: HTMLDivElement;
  let portal: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    portal = document.createElement('div');
    document.body.appendChild(host);
    document.body.appendChild(portal);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    portal.remove();
    vi.clearAllMocks();
  });

  const renderWithCatalog = async (
    element: ReactElement,
    catalog: PersonalWorkerCatalogValue,
  ) => {
    await act(async () => {
      root.render(
        <WebShellPortalRootContext.Provider value={portal}>
          <I18nProvider language="en">
            <PersonalWorkerCatalogContext.Provider value={catalog}>
              {element}
            </PersonalWorkerCatalogContext.Provider>
          </I18nProvider>
        </WebShellPortalRootContext.Provider>,
      );
    });
  };

  const headerBadge = () =>
    host.querySelector(
      '[data-testid="header-location"] [data-testid="managed-session-workspace-badge"]',
    );

  it('local-only context renders no worker badge in the session header', async () => {
    await renderWithCatalog(
      <HeaderDisplayHarness
        summary={makeSummary('ws_local_1')}
        workspaceLabelMap={new Map([['ws_local_1', 'fastjson2']])}
      />,
      makeCatalog(),
    );
    expect(headerBadge()).toBeNull();
    expect(
      host.querySelector('[data-testid="header-location"] [data-slot="badge"]')
        ?.textContent,
    ).toBe('Completed');
  });

  it('remote workspace present renders the remote worker badge', async () => {
    const node = makeWorkerNode();
    const record = makePersonalWorkspace();
    await renderWithCatalog(
      <HeaderDisplayHarness
        summary={makeSummary(record.workspaceId)}
        workspaceLabelMap={new Map([[record.workspaceId, 'fastjson2']])}
      />,
      makeCatalog({ nodes: [node], workspaces: [record] }),
    );
    const badge = headerBadge()!;
    expect(badge.getAttribute('data-workspace-execution')).toBe(
      'remote-worker',
    );
    expect(badge.textContent).toBe('MacBook Pro');
  });

  it('local session shows the Local badge when another workspace has worker context', async () => {
    const node = makeWorkerNode();
    const record = makePersonalWorkspace();
    await renderWithCatalog(
      <HeaderDisplayHarness
        summary={makeSummary('ws_local_1')}
        workspaceLabelMap={
          new Map([
            ['ws_local_1', 'fastjson2'],
            [record.workspaceId, 'fastjson2'],
          ])
        }
      />,
      makeCatalog({ nodes: [node], workspaces: [record] }),
    );
    const badge = headerBadge()!;
    expect(badge.getAttribute('data-workspace-execution')).toBe('local');
    expect(badge.textContent).toBe('This machine');
    expect(badge.className).toContain('hidden sm:inline-flex');
  });

  it('shows the Local badge when only the label map contains a worker workspace', async () => {
    await renderWithCatalog(
      <HeaderDisplayHarness
        summary={makeSummary('ws_local_1')}
        workspaceLabelMap={
          new Map([
            ['ws_local_1', 'fastjson2'],
            ['pw_e3690eef6ced117d', 'remote repo'],
          ])
        }
      />,
      makeCatalog(),
    );
    const badge = headerBadge()!;
    expect(badge.getAttribute('data-workspace-execution')).toBe('local');
    expect(badge.textContent).toBe('This machine');
  });

  it('keeps the remote badge for a pw_ session workspace absent from the label map and catalog lists', async () => {
    await renderWithCatalog(
      <HeaderDisplayHarness
        summary={makeSummary('pw_e3690eef6ced117d')}
        workspaceLabelMap={new Map([['ws_local_1', 'fastjson2']])}
      />,
      makeCatalog(),
    );
    const badge = headerBadge()!;
    expect(badge.getAttribute('data-workspace-execution')).toBe(
      'remote-worker',
    );
    expect(badge.textContent).toBe('Remote worker');
  });

  it('shows the remote badge for a bound session workspace even when the probe reports no context', async () => {
    const record = makePersonalWorkspace({ workspaceId: 'ws-remote-9' });
    await renderWithCatalog(
      <HeaderDisplayHarness
        summary={makeSummary(record.workspaceId)}
        workspaceLabelMap={new Map()}
      />,
      makeCatalog({
        supported: false,
        workspaces: [record],
        hasPersonalWorkerContext: false,
      }),
    );
    const badge = headerBadge()!;
    expect(badge.getAttribute('data-workspace-execution')).toBe(
      'remote-worker',
    );
  });

  it('local-only standalone binding shows no execution attribute or worker host', async () => {
    await renderWithCatalog(
      <ManagedStandaloneWorkspaceBinding
        summary={makeSummary('ws_local_1')}
        workspaceLabelMap={new Map([['ws_local_1', 'fastjson2']])}
        className=""
      />,
      makeCatalog(),
    );
    const binding = host.querySelector('[data-managed-workspace-binding]')!;
    expect(binding.getAttribute('data-workspace-execution')).toBeNull();
    expect(
      binding.querySelector('[data-testid="managed-standalone-worker-host"]'),
    ).toBeNull();
  });

  it('remote standalone binding marks remote-worker execution with host and path', async () => {
    const node = makeWorkerNode();
    const record = makePersonalWorkspace();
    await renderWithCatalog(
      <ManagedStandaloneWorkspaceBinding
        summary={makeSummary(record.workspaceId)}
        workspaceLabelMap={new Map([[record.workspaceId, 'fastjson2']])}
        className=""
      />,
      makeCatalog({ nodes: [node], workspaces: [record] }),
    );
    const binding = host.querySelector('[data-managed-workspace-binding]')!;
    expect(binding.getAttribute('data-workspace-execution')).toBe(
      'remote-worker',
    );
    expect(
      binding.querySelector('[data-testid="managed-standalone-worker-host"]')
        ?.textContent,
    ).toContain('MacBook Pro');
    expect(
      binding.querySelector('[data-testid="managed-standalone-worker-path"]')
        ?.textContent,
    ).toContain('/Users/wenshao/git/fastjson2/core');
  });

  it('local session in worker context marks local standalone execution', async () => {
    const node = makeWorkerNode();
    const record = makePersonalWorkspace();
    await renderWithCatalog(
      <ManagedStandaloneWorkspaceBinding
        summary={makeSummary('ws_local_1')}
        workspaceLabelMap={
          new Map([
            ['ws_local_1', 'fastjson2'],
            [record.workspaceId, 'fastjson2'],
          ])
        }
      />,
      makeCatalog({ nodes: [node], workspaces: [record] }),
    );
    const binding = host.querySelector('[data-managed-workspace-binding]')!;
    expect(binding.getAttribute('data-workspace-execution')).toBe('local');
    expect(
      binding.querySelector('[data-testid="managed-standalone-worker-host"]')
        ?.textContent,
    ).toContain('This machine');
  });

  it('marks local standalone execution when only the label map contains a worker workspace', async () => {
    await renderWithCatalog(
      <ManagedStandaloneWorkspaceBinding
        summary={makeSummary('ws_local_1')}
        workspaceLabelMap={
          new Map([
            ['ws_local_1', 'fastjson2'],
            ['pw_e3690eef6ced117d', 'remote repo'],
          ])
        }
        className=""
      />,
      makeCatalog(),
    );
    const binding = host.querySelector('[data-managed-workspace-binding]')!;
    expect(binding.getAttribute('data-workspace-execution')).toBe('local');
    expect(
      binding.querySelector('[data-testid="managed-standalone-worker-host"]')
        ?.textContent,
    ).toContain('This machine');
  });
});
