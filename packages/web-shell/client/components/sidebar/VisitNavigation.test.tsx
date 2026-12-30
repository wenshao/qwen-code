// @vitest-environment jsdom
/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DaemonClient } from '@qwen-code/sdk/daemon';
import { markSessionCatalogDeleted } from '../../session-catalog/session-catalog-store';
import { VisitNavigation } from './VisitNavigation';
import { useVisitNavigation } from './use-visit-navigation';

vi.mock('../../i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let client: DaemonClient;
const onWorkspace = vi.fn();
const onStandalone = vi.fn();
const onError = vi.fn();
const back = () =>
  container.querySelector<HTMLButtonElement>(
    '[aria-label="sidebar.visitBack"]',
  )!;
const forward = () =>
  container.querySelector<HTMLButtonElement>(
    '[aria-label="sidebar.visitForward"]',
  )!;

function Fixture({
  id,
  cwd,
  active,
  error,
  trusted,
}: {
  id: string;
  cwd: string;
  active: boolean;
  error?: string;
  trusted: boolean;
}) {
  const navigation = useVisitNavigation(
    client,
    {
      status: 'connected',
      sessionId: id,
      error,
      sessionContext: cwd ? { kind: 'workspace', cwd } : { kind: 'standalone' },
    },
    {
      active,
      onWorkspace,
      onStandalone,
      onNavigate: vi.fn(),
      onError,
      workspaces: ['/a', '/b'].map((cwd, index) => ({
        id: cwd,
        cwd,
        primary: !index,
        trusted: !index || trusted,
      })),
    },
  );
  return <VisitNavigation {...navigation} />;
}

async function render(
  id: string,
  cwd = '/a',
  {
    active = true,
    error,
    trusted = true,
  }: { active?: boolean; error?: string; trusted?: boolean } = {},
) {
  await act(async () =>
    root.render(<Fixture {...{ id, cwd, active, error, trusted }} />),
  );
}

beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
  client = {} as DaemonClient;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('traverses only confirmed visits and truncates forward on a new branch', async () => {
  const go = vi.spyOn(window.history, 'go');
  await render('A');
  expect(back()).toBeNull();
  await render('B');
  await render('C');
  expect(forward().disabled).toBe(true);
  await act(async () => back().click());
  expect(onWorkspace).toHaveBeenCalledWith('B', '/a');
  expect(back().disabled).toBe(true);
  await render('B');
  await render('B');
  await act(async () => forward().click());
  expect(onWorkspace).toHaveBeenLastCalledWith('C', '/a');
  await render('C');
  await act(async () => back().click());
  await render('B');
  await render('D');
  expect(forward().disabled).toBe(true);
  await act(async () => back().click());
  await render('B');
  await act(async () => forward().click());
  expect(onWorkspace).toHaveBeenLastCalledWith('D', '/a');
  expect(go).not.toHaveBeenCalled();
});

it('ignores hidden, inactive, failed and duplicate transitions, but preserves A B A', async () => {
  await render('A');
  await render('B');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await render('hidden');
  await render('A');
  hidden.mockReturnValue(false);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await render('inactive', '/a', { active: false });
  await render('failed', '/a', { error: 'failed' });
  await render('A');
  await act(async () => back().click());
  expect(onWorkspace).toHaveBeenLastCalledWith('B', '/a');
  await render('B');
  await act(async () => back().click());
  expect(onWorkspace).toHaveBeenLastCalledWith('A', '/a');
});

it('separates standalone and same-ID workspaces, resetting even across an inactive client', async () => {
  await render('id');
  await render('id', '/b');
  await render('id', '');
  await act(async () => back().click());
  expect(onWorkspace).toHaveBeenCalledWith('id', '/b');
  await render('id', '/b');
  await act(async () => forward().click());
  expect(onStandalone).toHaveBeenCalledWith('id');
  const old = client;
  client = {} as DaemonClient;
  await render('id', '/a', { active: false });
  client = old;
  await render('id');
  expect(back()).toBeNull();
});

it('skips deleted and no longer trusted scopes without dropping other workspaces', async () => {
  await render('id');
  await render('id', '/b');
  await render('removed');
  await render('C');
  markSessionCatalogDeleted(client, ['removed'], '/a');
  await render('C', '/a', { trusted: false });
  await act(async () => back().click());
  expect(onWorkspace).toHaveBeenCalledWith('id', '/a');
});

it('unblocks after a connection error and ignores a late rejection from another daemon', async () => {
  await render('A');
  await render('B');
  await act(async () => back().click());
  await render('B', '/a', { error: 'failed' });
  await render('B');
  expect(back().disabled).toBe(false);
  let reject!: (error: Error) => void;
  onWorkspace.mockReturnValueOnce(
    new Promise<void>((_, fail) => {
      reject = fail;
    }),
  );
  await act(async () => {
    back().click();
    back().click();
  });
  expect(onWorkspace).toHaveBeenCalledTimes(2);
  client = {} as DaemonClient;
  await render('C');
  await act(async () => reject(new Error('old')));
  expect(onError).not.toHaveBeenCalled();
  expect(back()).toBeNull();
});

it('retries transient failures but skips permanent misses and keeps forward intact', async () => {
  await render('A');
  await render('B');
  await render('C');
  onWorkspace
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce({ code: 'session_not_found' });
  for (const id of ['B', 'B', 'A']) {
    await act(async () => back().click());
    expect(onWorkspace).toHaveBeenLastCalledWith(id, '/a');
  }
  expect(onError).toHaveBeenCalledTimes(2);
  await render('A');
  await act(async () => forward().click());
  expect(onWorkspace).toHaveBeenLastCalledWith('C', '/a');
});
