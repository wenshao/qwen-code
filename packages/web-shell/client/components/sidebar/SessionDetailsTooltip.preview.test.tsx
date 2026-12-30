/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n';
import { SessionRow } from '../../sidebar-core/SessionRow';
import {
  SessionDetailsContent,
  SessionDetailsTooltip,
} from './SessionDetailsTooltip';

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const props = { label: 'Release', time: '', completedUnread: true };
const session = {
  sessionId: 'same',
  workspaceCwd: '/alpha',
  artifactCount: 3,
  goal: {
    status: 'active' as const,
    objective: 'Verify packages',
    updatedAt: '2026-12-01T12:00:00Z',
  },
  turnError: { message: 'private error' },
};

beforeEach(() => {
  document.body.appendChild(host);
  root = createRoot(host);
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['sheet', 'popover'] as const)(
  'previews only current catalog facts in %s',
  (variant) => {
    const render = (
      data: typeof session & { artifactCountPending?: boolean },
      readOnly = false,
    ) =>
      act(() =>
        root.render(
          <I18nProvider language="en">
            <SessionDetailsContent
              {...props}
              variant={variant}
              readOnly={readOnly}
              session={data}
            />
          </I18nProvider>,
        ),
      );
    render(session);
    expect(host.textContent).toMatch(
      /Finished.*Artifacts \(3\).*Verify packages.*\/alpha/,
    );
    expect(host.textContent).not.toContain('private error');
    render({
      ...session,
      workspaceCwd: '/beta',
      artifactCountPending: true,
      goal: { ...session.goal, objective: 'Check docs' },
    });
    expect(host.textContent).toContain('Check docs');
    expect(host.textContent).not.toMatch(/Artifacts|Verify packages/);
    render(session, true);
    expect(host.textContent).not.toMatch(/Artifacts|Verify packages/);
    expect(fetch).not.toHaveBeenCalled();
  },
);

it('distinguishes interrupted tasks without inventing counts', () => {
  const render = (needsContinuation: boolean) =>
    act(() =>
      root.render(
        <I18nProvider language="en">
          <SessionDetailsContent
            {...props}
            completedUnread={false}
            session={{
              sessionId: 'empty',
              workspaceCwd: '/a',
              needsContinuation,
            }}
          />
        </I18nProvider>,
      ),
    );
  render(true);
  expect(host.textContent).toContain('Continue execution needed');
  expect(host.textContent).not.toContain('Idle');
  render(false);
  expect(host.textContent).not.toMatch(
    /Artifacts|client|Continue execution needed/,
  );
});

it('previews on row focus and hover without opening the session', async () => {
  vi.useFakeTimers();
  const activate = vi.fn();
  act(() =>
    root.render(
      <I18nProvider language="en">
        <SessionDetailsTooltip {...props} session={session}>
          <SessionRow
            active={false}
            running={false}
            status={null}
            onClick={activate}
          >
            Release<button type="button">More</button>
          </SessionRow>
        </SessionDetailsTooltip>
      </I18nProvider>,
    ),
  );
  const row = host.querySelector<HTMLElement>('[role="button"]')!;
  const preview = () => document.querySelector('[role="dialog"]');
  const wait = () =>
    act(async () => {
      vi.advanceTimersByTime(300);
    });
  act(() => row.focus());
  await wait();
  expect(preview()?.textContent).toContain('Artifacts (3)');
  expect(document.activeElement).toBe(row);
  act(() => {
    row.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
  });
  await wait();
  expect(preview()).toBeNull();
  act(() => host.querySelector('button')!.focus());
  await wait();
  expect(preview()).toBeNull();
  act(() => row.focus());
  act(() => row.blur());
  await wait();
  expect(preview()).toBeNull();
  act(() => {
    row.dispatchEvent(new Event('pointerover', { bubbles: true }));
  });
  await wait();
  expect(preview()?.textContent).toContain('Verify packages');
  expect(activate).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
