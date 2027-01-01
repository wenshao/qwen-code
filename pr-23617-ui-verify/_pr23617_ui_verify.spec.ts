import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from './utils/test';
import {
  createWebShellDaemonScenario,
  installMockDaemon,
} from './utils/mockDaemon';

const outDir = '/tmp/pr23617-ui-verify';
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/evidence.jsonl`, '');

const primary = '/tmp/pr23617-ui-verify/primary';
const secondary = '/tmp/pr23617-ui-verify/secondary';
const now = '2026-09-07T00:00:00.000Z';

function retained(id: string, cwd: string, displayName: string) {
  return {
    sessionId: id,
    workspaceCwd: cwd,
    displayName,
    createdAt: now,
    updatedAt: now,
    clientCount: 0,
    hasActivePrompt: false,
    worktree: {
      slug: id,
      path: `${cwd}/.qwen/worktrees/${id}`,
      branch: '',
      worktreeRemoved: { archiveKey: `${id}.tar.gz` },
      canRestore: true,
    },
  };
}

function active(id: string, cwd: string, displayName: string) {
  return {
    sessionId: id,
    workspaceCwd: cwd,
    displayName,
    createdAt: now,
    updatedAt: now,
    clientCount: 1,
    hasActivePrompt: false,
  };
}

function restoredEnvelope(
  id: string,
  cwd: string,
  state: unknown,
) {
  return {
    sessionId: id,
    workspaceCwd: cwd,
    worktree: {
      slug: id,
      path: `${cwd}/.qwen/worktrees/${id}`,
      branch: '',
    },
    currentCwd: `${cwd}/.qwen/worktrees/${id}`,
    worktreeState: 'persisted-v1',
    attached: false,
    clientId: `restored-${id}`,
    state,
    compactedReplay: [],
    liveJournal: [],
    lastEventId: 0,
  };
}

function cwdFromPath(pathname: string): string {
  const parts = pathname.split('/');
  return parts[1] === 'workspaces'
    ? decodeURIComponent(parts[2]!)
    : primary;
}

async function openOverview(page: Page, baseURL: string) {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  (page as unknown as { __verifyPageErrors: string[] }).__verifyPageErrors =
    pageErrors;
  await page.goto(`${baseURL}/?language=en`);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page
    .getByRole('button', { name: 'Session Overview', exact: true })
    .click();
  const panel = page.locator('[data-web-shell-session-panel]');
  await expect(panel).toBeVisible();
  return panel;
}

function rowFor(panel: ReturnType<Page['locator']>, name: string) {
  return panel.locator('tr').filter({ hasText: name }).first();
}

async function openTwoWorkspaceScenario(
  page: Page,
  baseURL: string,
  opts: {
    workspaceSessions: Record<string, unknown[]>;
    features: string[];
    live?: boolean;
  },
) {
  const sessions = [
    ...(opts.workspaceSessions[primary] ?? []),
    ...(opts.workspaceSessions[secondary] ?? []),
  ] as Parameters<typeof createWebShellDaemonScenario>[0]['sessions'];
  const scenario = createWebShellDaemonScenario({
    workspaceCwd: primary,
    sessionId: 'main-session',
    displayName: 'Main session',
    sessions,
    sessionCatalogVersion: { generation: 'verify-gen', revision: 0 },
    capabilities: {
      sessionLiveStatePollIntervalMs: 250,
      features: opts.features,
      workspaces: [
        { id: 'primary', cwd: primary, primary: true, trusted: true },
        { id: 'secondary', cwd: secondary, primary: false, trusted: true },
      ],
    },
  });
  await installMockDaemon(page, scenario, { baseURL });
  return scenario;
}

test('claim 1: live-state backoff keeps manual Refresh retry usable and settles waiter', async ({
  page,
  baseURL,
}) => {
  const base = String(baseURL);
  const rawError = 'PRIVATE_A_CATALOG_23617';
  const retainedA = retained('retained-a', primary, 'Retained primary');
  const activeB = active('active-b', secondary, 'Secondary active');
  const scenario = await openTwoWorkspaceScenario(page, base, {
    workspaceSessions: {
      [primary]: [active('main-session', primary, 'Main session'), retainedA],
      [secondary]: [activeB],
    },
    features: [
      'session_events',
      'session_source_metadata',
      'workspace_qualified_rest_core',
      'workspace_session_live_state',
      'workspace_session_metadata',
      'session_worktree_restore_v1',
      'session_archive',
    ],
    live: true,
  });

  let aListCalls = 0;
  let aFailNext: string | null = null;
  let bPhase = 'stable';
  let bLiveCalls = 0;
  let bFailures = 0;
  const restores: string[] = [];

  const liveResult = (cwd: string, revision: number) => ({
    v: 1,
    catalogVersion: { generation: 'verify-gen', revision },
    sessions: (cwd === primary
      ? [scenario.sessions[0]]
      : [scenario.sessions[2]]
    ).map((session) => ({
      sessionId: session!.sessionId,
      clientCount: 1,
      hasActivePrompt: false,
      isWaitingForPermission: false,
      isWaitingForUserQuestion: false,
    })),
  });

  await page.route(/\/workspaces?\/[^/]+\/sessions(?:\?|$)/, async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const cwd = cwdFromPath(new URL(req.url()).pathname);
    if (cwd === primary) aListCalls++;
    if (cwd === primary && aFailNext) {
      const message = aFailNext;
      aFailNext = null;
      await route.fulfill({ status: 500, json: { error: message } });
      return;
    }
    await route.fulfill({
      json: {
        sessions: cwd === primary ? [scenario.sessions[0], retainedA] : [activeB],
      },
    });
  });
  await page.route(
    /\/workspaces\/[^/]+\/sessions\/live-state(?:\?|$)/,
    async (route) => {
      const cwd = cwdFromPath(new URL(route.request().url()).pathname);
      if (cwd === secondary) {
        if (bPhase === 'failing') {
          bLiveCalls++;
          if (bLiveCalls <= 3) {
            await route.fulfill({ json: liveResult(cwd, bLiveCalls) });
          } else {
            bFailures++;
            await route.fulfill({
              status: 500,
              json: { error: 'live-state unavailable' },
            });
          }
          return;
        }
        await route.fulfill({ json: liveResult(cwd, 0) });
        return;
      }
      await route.fulfill({ json: liveResult(cwd, 0) });
    },
  );
  await page.route(/\/session\/[^/]+\/worktree-restore(?:\?|$)/, async (route) => {
    const sessionId = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').at(-2)!,
    );
    restores.push(sessionId);
    const cwd = sessionId === 'retained-a' ? primary : secondary;
    await route.fulfill({
      json: restoredEnvelope(sessionId, cwd, scenario.state),
    });
  });
  await page.route(/\/session\/[^/]+\/detach(?:\?|$)/, (route) =>
    route.fulfill({ json: { detached: true } }),
  );

  const panel = await openOverview(page, base);
  await expect(rowFor(panel, 'Retained primary')).toBeVisible();
  await expect(rowFor(panel, 'Secondary active')).toBeVisible();

  bPhase = 'failing';
  const refresh = panel.getByRole('button', { name: /Refresh/ }).first();
  await refresh.click();
  await expect.poll(() => bFailures, { timeout: 30000 }).toBeGreaterThan(0);
  await expect(refresh).toBeEnabled({ timeout: 20000 });

  const aBeforeRestore = aListCalls;
  aFailNext = rawError;
  await rowFor(panel, 'Retained primary')
    .locator('[data-web-shell-session-restore-worktree]')
    .click();
  const alert = panel.locator('[role="alert"]');
  await expect(alert).toContainText('Snapshot restored, but the session did not open.');
  await expect(refresh).toBeEnabled();
  await expect(panel).not.toContainText(rawError);
  await page.screenshot({ path: `${outDir}/claim1-after-restore.png` });

  const bLiveBeforeRetry = bLiveCalls;
  await refresh.click();
  await expect(alert).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  expect(aListCalls).toBe(aBeforeRestore + 2);
  expect(bLiveCalls).toBe(bLiveBeforeRetry);
  expect(restores).toEqual(['retained-a']);
  await page.screenshot({ path: `${outDir}/claim1-after-retry.png` });
  appendFileSync(
    `${outDir}/evidence.jsonl`,
    `${JSON.stringify({
      claim: 1,
      head: '939ec43e68f9d64bcfa7cd71457d2fe3d6621c5f',
      browser: page.context().browser()?.version(),
      bLiveVersionsThenFailure: { calls: bLiveCalls, failures: bFailures },
      refreshEnabledAfterRestoreFailure: true,
      retryAddedAListRequests: aListCalls - aBeforeRestore - 1,
      restoreRequests: restores.length,
      bLiveCallsDuringRetry: bLiveCalls - bLiveBeforeRetry,
      rawErrorVisible: false,
      alertClearedAfterRetry: true,
      pageErrors: (page as unknown as { __verifyPageErrors: string[] })
        .__verifyPageErrors,
      screenshots: ['claim1-after-restore.png', 'claim1-after-retry.png'],
    })}\n`,
  );
});

test('claim 2: sibling rename during pending retry keeps Refresh disabled and hides raw errors', async ({
  page,
  baseURL,
}) => {
  const base = String(baseURL);
  const rawError = 'PRIVATE_RENAME_CATALOG_23617';
  const retainedA = retained('retained-a', primary, 'Retained primary');
  let failNext: string | null = null;
  let holdRequests = false;
  let heldCount = 0;
  let releaseHold: (() => void) | null = null;
  let restoreCalls = 0;

  await openTwoWorkspaceScenario(page, base, {
    workspaceSessions: { [primary]: [retainedA] },
    features: [
      'session_events',
      'session_source_metadata',
      'workspace_qualified_rest_core',
      'session_worktree_restore_v1',
      'workspace_session_metadata',
    ],
  });

  await page.route(/\/workspaces?\/[^/]+\/sessions(?:\?|$)/, async (route) => {
    const cwd = cwdFromPath(new URL(route.request().url()).pathname);
    if (cwd !== primary) {
      await route.fulfill({ json: { sessions: [] } });
      return;
    }
    if (holdRequests) {
      holdRequests = false;
      heldCount++;
      await new Promise<void>((resolve) => {
        releaseHold = resolve;
      });
    }
    if (failNext) {
      const message = failNext;
      failNext = null;
      await route.fulfill({ status: 500, json: { error: message } });
      return;
    }
    await route.fulfill({ json: { sessions: [retainedA] } });
  });
  await page.route(/\/session\/[^/]+\/worktree-restore(?:\?|$)/, async (route) => {
    restoreCalls++;
    await route.fulfill({
      json: restoredEnvelope('retained-a', primary, {
        displayName: 'Retained primary',
        models: { currentModelId: 'qwen-test', availableModels: [] },
        modes: { currentModeId: 'default' },
      }),
    });
  });
  await page.route(/\/session\/[^/]+\/detach(?:\?|$)/, (route) =>
    route.fulfill({ json: { detached: true } }),
  );

  const panel = await openOverview(page, base);
  const row = rowFor(panel, 'Retained primary');
  await expect(row).toBeVisible();
  failNext = rawError;

  await row.locator('[data-web-shell-session-restore-worktree]').click();
  const alert = panel.locator('[role="alert"]');
  await expect(alert).toContainText('Snapshot restored, but the session did not open.');
  const refresh = panel.getByRole('button', { name: /Refresh/ }).first();

  holdRequests = true;
  await refresh.click();
  await expect(refresh).toBeDisabled();
  await expect.poll(() => heldCount).toBe(1);
  await expect(alert).toContainText('Snapshot restored');

  const rename = row.getByRole('button', { name: 'Rename', exact: true });
  await expect(rename).toBeVisible();
  await rename.click();
  await expect(alert).toHaveCount(0);
  await expect(refresh).toBeDisabled();
  await expect(panel).not.toContainText(rawError);
  await expect(panel).not.toContainText('private catalog detail');
  await page.screenshot({ path: `${outDir}/claim2-pending-rename.png` });

  releaseHold!();
  await expect(refresh).toBeEnabled();
  expect(restoreCalls).toBe(1);
  appendFileSync(
    `${outDir}/evidence.jsonl`,
    `${JSON.stringify({
      claim: 2,
      head: '939ec43e68f9d64bcfa7cd71457d2fe3d6621c5f',
      browser: page.context().browser()?.version(),
      retryHeldRequestObserved: heldCount,
      refreshDisabledAfterRename: true,
      alertCountAfterRename: 0,
      rawErrorVisible: false,
      refreshEnabledAfterRetryResolved: true,
      restoreRequests: restoreCalls,
      pageErrors: (page as unknown as { __verifyPageErrors: string[] })
        .__verifyPageErrors,
      screenshot: 'claim2-pending-rename.png',
    })}\n`,
  );
});

test('claim 3: alternating workspace restore failures keep only the current alert', async ({
  page,
  baseURL,
}) => {
  const base = String(baseURL);
  const firstId = 'retained-a';
  const secondId = 'retained-b';
  const first = retained(firstId, primary, 'Primary snapshot');
  const second = retained(secondId, secondary, 'Secondary snapshot');
  const rawFirst = 'PRIVATE_FIRST_CATALOG_23617';
  const rawSecond = 'PRIVATE_SECOND_CATALOG_23617';
  const failNext = new Map<string, string>();
  const held: Array<() => void> = [];
  let holdCwd: string | null = null;
  const restores: string[] = [];

  await openTwoWorkspaceScenario(page, base, {
    workspaceSessions: {
      [primary]: [first],
      [secondary]: [second],
    },
    features: [
      'session_events',
      'session_source_metadata',
      'workspace_qualified_rest_core',
      'session_worktree_restore_v1',
      'workspace_session_metadata',
    ],
  });

  await page.route(/\/workspaces?\/[^/]+\/sessions(?:\?|$)/, async (route) => {
    const cwd = cwdFromPath(new URL(route.request().url()).pathname);
    if (holdCwd === cwd) {
      await new Promise<void>((resolve) => {
        held.push(resolve);
      });
    }
    const failure = failNext.get(cwd);
    if (failure) {
      failNext.delete(cwd);
      await route.fulfill({ status: 500, json: { error: failure } });
      return;
    }
    await route.fulfill({
      json: { sessions: cwd === primary ? [first] : [second] },
    });
  });
  await page.route(/\/session\/[^/]+\/worktree-restore(?:\?|$)/, async (route) => {
    const id = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').at(-2)!,
    );
    restores.push(id);
    const cwd = id === firstId ? primary : secondary;
    await route.fulfill({
      json: restoredEnvelope(id, cwd, {
        displayName: id === firstId ? 'Primary snapshot' : 'Secondary snapshot',
        models: { currentModelId: 'qwen-test', availableModels: [] },
        modes: { currentModeId: 'default' },
      }),
    });
  });
  await page.route(/\/session\/[^/]+\/detach(?:\?|$)/, (route) =>
    route.fulfill({ json: { detached: true } }),
  );

  const panel = await openOverview(page, base);
  await expect(rowFor(panel, 'Primary snapshot')).toBeVisible();
  await expect(rowFor(panel, 'Secondary snapshot')).toBeVisible();
  const refresh = panel.getByRole('button', { name: /Refresh/ }).first();
  const alert = panel.locator('[role="alert"]');

  failNext.set(primary, rawFirst);
  await rowFor(panel, 'Primary snapshot')
    .locator('[data-web-shell-session-restore-worktree]')
    .click();
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText('Snapshot restored');

  holdCwd = primary;
  await refresh.click();
  await expect(refresh).toBeDisabled();
  await expect.poll(() => held.length).toBe(1);

  failNext.set(secondary, rawSecond);
  await rowFor(panel, 'Secondary snapshot')
    .locator('[data-web-shell-session-restore-worktree]')
    .click();
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText('Snapshot restored');
  await expect(refresh).toBeDisabled();
  await expect(panel).not.toContainText(rawFirst);
  await expect(panel).not.toContainText(rawSecond);
  await page.screenshot({ path: `${outDir}/claim3-both-pending.png` });

  holdCwd = null;
  held.shift()!();
  await expect(refresh).toBeEnabled();
  await expect(alert).toHaveCount(1);
  await expect(panel).not.toContainText(rawFirst);
  await expect(panel).not.toContainText(rawSecond);
  await page.screenshot({ path: `${outDir}/claim3-first-resolved.png` });

  await refresh.click();
  await expect(alert).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  expect(restores.sort()).toEqual([firstId, secondId].sort());
  appendFileSync(
    `${outDir}/evidence.jsonl`,
    `${JSON.stringify({
      claim: 3,
      head: '939ec43e68f9d64bcfa7cd71457d2fe3d6621c5f',
      browser: page.context().browser()?.version(),
      alertsWhileBothRestoresFail: 1,
      alertsAfterFirstRetryResolves: 1,
      rawErrorsVisible: false,
      refreshDisabledDuringPendingRetry: true,
      refreshEnabledAfterFirstRetry: true,
      alertClearedAfterSecondRetry: true,
      restoreRequests: restores.length,
      pageErrors: (page as unknown as { __verifyPageErrors: string[] })
        .__verifyPageErrors,
      screenshots: ['claim3-both-pending.png', 'claim3-first-resolved.png'],
    })}\n`,
  );
});
