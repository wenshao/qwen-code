// @vitest-environment jsdom
/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../i18n';
import { WebShellPortalRootContext } from '../../../portalRoot';
import { RemoteComputeNodesCard } from './RemoteComputeNodesCard';
import type {
  PersonalWorkspaceRecord,
  WorkerGatewayNode,
} from './worker-gateway-client';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeNode(
  overrides: Partial<WorkerGatewayNode> = {},
): WorkerGatewayNode {
  return {
    nodeId: 'node-alpha',
    displayName: 'Alpha Workstation',
    status: 'ACTIVE',
    onlineState: 'ONLINE',
    online: true,
    tokenGeneration: 1,
    protocolVersion: 1,
    clientVersion: '0.31.0',
    platform: 'linux',
    capabilities: ['git'],
    allowedRoots: ['/srv/repos/A', '/srv/repos/B'],
    lastHeartbeatAt: Date.now(),
    revokedAt: null,
    createdAt: Date.now() - 60_000,
    updatedAt: Date.now(),
    ...overrides,
  };
}

function setInputValue(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function findButton(
  root: ParentNode,
  label: string,
): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === label,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('RemoteComputeNodesCard regression fixtures', () => {
  let container: HTMLDivElement;
  let portalRoot: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    portalRoot = document.createElement('div');
    portalRoot.setAttribute('data-web-shell-portal-root', '');
    document.body.append(container, portalRoot);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    portalRoot.remove();
    vi.clearAllMocks();
  });

  const renderCard = async (
    request: (path: string, init?: RequestInit) => Promise<Response>,
    options: { gatewayOrigin?: string } = {},
  ) => {
    await act(async () => {
      root.render(
        <WebShellPortalRootContext.Provider value={portalRoot}>
          <I18nProvider language="en">
            <RemoteComputeNodesCard request={request} {...options} />
          </I18nProvider>
        </WebShellPortalRootContext.Provider>,
      );
    });
  };

  const openBindDialog = async (
    request: (path: string, init?: RequestInit) => Promise<Response>,
  ) => {
    await renderCard(request);
    await vi.waitFor(() => {
      expect(findButton(container, 'Bind workspace')).toBeDefined();
    });
    await act(async () => {
      findButton(container, 'Bind workspace')!.click();
    });
    return portalRoot.querySelector(
      '[data-testid="worker-workspace-bind-dialog"]',
    )!;
  };

  it('ignores a stale probe rejection after the path changes (M03)', async () => {
    const probe = deferred<Response>();
    const request = vi.fn(async (path: string) => {
      if (path === '/v1/personal-workers/nodes') {
        return jsonResponse({ nodes: [makeNode()] });
      }
      if (path === '/v1/personal-workers/workspaces') {
        return jsonResponse({ workspaces: [] });
      }
      if (path === '/v1/personal-workers/probe-directory') {
        return probe.promise;
      }
      return jsonResponse({}, 404);
    });
    const dialog = await openBindDialog(request);
    const pathInput = dialog.querySelector<HTMLInputElement>(
      '#worker-workspace-path',
    )!;
    await act(async () => {
      setInputValue(pathInput, '/srv/repos/A');
    });
    await act(async () => {
      findButton(dialog, 'Probe directory')!.click();
    });
    expect(findButton(dialog, 'Probing…')).toBeDefined();
    await act(async () => {
      findButton(dialog, '/srv/repos/B')!.click();
    });
    await act(async () => {
      probe.reject(new Error('stale probe failure'));
      await flushAsync();
    });
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    expect(dialog.textContent).not.toContain('stale probe failure');
    expect(findButton(dialog, 'Probe directory')).toBeDefined();
  });

  it('does not show stale create success or failure feedback after switching paths (M05)', async () => {
    const createDeferrals: Array<ReturnType<typeof deferred<Response>>> = [];
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/v1/personal-workers/nodes') {
        return jsonResponse({ nodes: [makeNode()] });
      }
      if (
        path === '/v1/personal-workers/workspaces' &&
        init?.method === 'GET'
      ) {
        return jsonResponse({ workspaces: [] });
      }
      if (
        path === '/v1/personal-workers/workspaces' &&
        init?.method === 'POST'
      ) {
        const pending = deferred<Response>();
        createDeferrals.push(pending);
        return pending.promise;
      }
      return jsonResponse({}, 404);
    });
    const dialog = await openBindDialog(request);
    const pathInput = dialog.querySelector<HTMLInputElement>(
      '#worker-workspace-path',
    )!;
    await act(async () => {
      setInputValue(pathInput, '/srv/repos/A');
    });
    await act(async () => {
      findButton(dialog, 'Create workspace')!.click();
    });
    expect(createDeferrals).toHaveLength(1);
    await act(async () => {
      findButton(dialog, '/srv/repos/B')!.click();
    });
    const staleWorkspace: PersonalWorkspaceRecord = {
      workspaceId: 'ws-stale',
      nodeId: 'node-alpha',
      canonicalRoot: '/srv/repos/A',
      virtualMountRoot: '/mnt/ws-stale',
      aliasPath: '/mnt/ws-stale',
      displayName: 'stale',
      isolationClass: 'session',
    };
    await act(async () => {
      createDeferrals[0]!.resolve(jsonResponse(staleWorkspace));
      await flushAsync();
    });
    expect(
      dialog.querySelector('[data-testid="workspace-created-result"]'),
    ).toBeNull();

    await act(async () => {
      setInputValue(pathInput, '/srv/repos/A');
    });
    await act(async () => {
      findButton(dialog, 'Create workspace')!.click();
    });
    expect(createDeferrals).toHaveLength(2);
    await act(async () => {
      findButton(dialog, '/srv/repos/B')!.click();
    });
    await act(async () => {
      createDeferrals[1]!.reject(new Error('stale create failure'));
      await flushAsync();
    });
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    expect(dialog.textContent).not.toContain('stale create failure');
  });

  it('surfaces first-load 401 and 400 gateway errors without alwaysVisible (M06)', async () => {
    const scenarios = [
      {
        status: 401,
        body: {
          error: { code: 'management_unauthorized', message: 'Unauthorized' },
        },
        expected: 'Management authentication is required',
      },
      {
        status: 400,
        body: { error: { code: 'invalid_request', message: 'Bad request' } },
        expected: 'Bad request',
      },
    ];
    for (const scenario of scenarios) {
      const request = vi.fn(async () =>
        jsonResponse(scenario.body, scenario.status),
      );
      await act(async () => {
        root.render(
          <WebShellPortalRootContext.Provider value={portalRoot}>
            <I18nProvider language="en">
              <RemoteComputeNodesCard key={scenario.status} request={request} />
            </I18nProvider>
          </WebShellPortalRootContext.Provider>,
        );
      });
      await vi.waitFor(() => {
        expect(
          container.querySelector('[data-testid="remote-compute-nodes-card"]'),
        ).not.toBeNull();
      });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        scenario.expected,
      );
    }
  });

  it('reloads nodes after approving a device code (M07)', async () => {
    let nodes: WorkerGatewayNode[] = [];
    let listCalls = 0;
    const request = vi.fn(async (path: string) => {
      if (path === '/v1/personal-workers/nodes') {
        listCalls += 1;
        return jsonResponse({ nodes });
      }
      if (path === '/v1/personal-workers/workspaces') {
        return jsonResponse({ workspaces: [] });
      }
      if (path === '/v1/personal-workers/device-codes/approve') {
        nodes = [
          makeNode({
            nodeId: 'node-approved',
            displayName: 'Approved Node',
          }),
        ];
        return jsonResponse({
          pairingId: 'pair-1',
          displayName: 'Approved Node',
          status: 'approved',
        });
      }
      return jsonResponse({}, 404);
    });
    await renderCard(request, { gatewayOrigin: 'https://gw.example.com' });
    await vi.waitFor(() => {
      expect(findButton(container, 'Pair device')).toBeDefined();
    });
    const listCallsBeforeApprove = listCalls;
    await act(async () => {
      findButton(container, 'Pair device')!.click();
    });
    const dialog = portalRoot.querySelector(
      '[data-testid="worker-pairing-dialog"]',
    )!;
    const codeInput = dialog.querySelector<HTMLInputElement>(
      '#worker-pairing-user-code',
    )!;
    await act(async () => {
      setInputValue(codeInput, 'ABCD-EFGH');
    });
    await act(async () => {
      findButton(dialog, 'Approve')!.click();
    });
    await vi.waitFor(() => {
      expect(
        container.querySelector(
          '[data-testid="compute-node-row-node-approved"]',
        ),
      ).not.toBeNull();
    });
    expect(listCalls).toBeGreaterThan(listCallsBeforeApprove);
  });

  it('degrades probe, drain, and placement actions on 405/501 responses (M08)', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/v1/personal-workers/nodes') {
        return jsonResponse({ nodes: [makeNode()] });
      }
      if (path === '/v1/personal-workers/workspaces') {
        return jsonResponse({ workspaces: [] });
      }
      if (path === '/v1/personal-workers/nodes/node-alpha/probe') {
        return jsonResponse(
          { error: { code: 'not_implemented', message: 'not implemented' } },
          501,
        );
      }
      if (path === '/v1/personal-workers/nodes/node-alpha/drain') {
        return jsonResponse(
          { error: { code: 'method_not_allowed', message: 'not allowed' } },
          405,
        );
      }
      if (path === '/v1/personal-workers/placement:preview') {
        return jsonResponse(
          { error: { code: 'not_implemented', message: 'not implemented' } },
          501,
        );
      }
      return jsonResponse({}, 404);
    });
    await renderCard(request);
    await vi.waitFor(() => {
      expect(
        container.querySelector('[data-testid="compute-node-row-node-alpha"]'),
      ).not.toBeNull();
    });
    const row = container.querySelector(
      '[data-testid="compute-node-row-node-alpha"]',
    )!;
    await act(async () => {
      findButton(row, 'Probe')!.click();
    });
    expect(
      container.querySelector('[data-testid="compute-nodes-notice"]')
        ?.textContent,
    ).toContain('Probe is not enabled');
    await act(async () => {
      findButton(row, 'Drain')!.click();
    });
    expect(
      container.querySelector('[data-testid="compute-nodes-notice"]')
        ?.textContent,
    ).toContain('Drain is not enabled');
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[data-testid="placement-preview-toggle"]',
        )!
        .click();
    });
    await act(async () => {
      findButton(container, 'Preview placement')!.click();
    });
    expect(
      container.querySelector('[data-testid="placement-preview-unsupported"]')
        ?.textContent,
    ).toContain('Placement preview is not enabled');
  });
});
