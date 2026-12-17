// @vitest-environment jsdom
import { act } from 'react';
import { flush, renderApp } from './test/app-fixture';
import { expect, it, vi } from 'vitest';
import styles from './App.module.css';
import {
  CARE_MODE_CHANGE_EVENT,
  CARE_MODE_STORAGE_KEY,
} from './care-mode/care-mode';
import type { ManagedAgentProvider } from './components/managed/managed-agent-provider';

it.each([false, true])(
  'keeps classic light scoped to the shell and its portal (shadowDom=%s)',
  async (shadowDom) => {
    const { container, rerender } = renderApp({ theme: 'light', shadowDom });
    await flush();
    const root = container.querySelector('[data-web-shell-root]')!;
    const portalScope = shadowDom
      ? document.querySelector('[data-web-shell-shadow-host="portals"]')!
          .shadowRoot!
      : document;
    const portal = portalScope.querySelector('[data-web-shell-portal-root]')!;
    for (const [theme, lightThemeVariant, classic] of [
      ['light', undefined, false],
      ['light', 'classic', true],
      ['dark', 'classic', false],
      ['light', 'classic', true],
      ['light', 'default', false],
    ] as const) {
      rerender({ theme, lightThemeVariant, shadowDom });
      for (const element of [root, portal]) {
        expect(element.isConnected).toBe(true);
        expect(element.classList.contains(styles.classicLight)).toBe(classic);
        expect(element.classList.contains('dark')).toBe(theme === 'dark');
      }
    }
  },
);

it('drops the classic palette while care mode is active', async () => {
  const { container } = renderApp({
    theme: 'light',
    lightThemeVariant: 'classic',
  });
  await flush();
  const root = container.querySelector('[data-web-shell-root]')!;
  const portal = document.querySelector('[data-web-shell-portal-root]')!;
  const setCareMode = async (enabled: boolean) => {
    if (enabled) {
      localStorage.setItem(CARE_MODE_STORAGE_KEY, 'true');
    } else {
      localStorage.removeItem(CARE_MODE_STORAGE_KEY);
    }
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(CARE_MODE_CHANGE_EVENT, { detail: enabled }),
      );
    });
    await flush();
  };
  expect(root.classList.contains(styles.classicLight)).toBe(true);
  expect(portal.classList.contains(styles.classicLight)).toBe(true);
  try {
    await setCareMode(true);
    expect(root.getAttribute('data-web-shell-care-mode')).toBe('true');
    expect(root.classList.contains(styles.classicLight)).toBe(false);
    expect(portal.getAttribute('data-web-shell-care-mode')).toBe('true');
    expect(portal.classList.contains(styles.classicLight)).toBe(false);
    await setCareMode(false);
    expect(root.classList.contains(styles.classicLight)).toBe(true);
    expect(portal.classList.contains(styles.classicLight)).toBe(true);
  } finally {
    localStorage.removeItem(CARE_MODE_STORAGE_KEY);
  }
});

it('passes the classic class to a plugin shadow panel mount', async () => {
  const previousUrl = window.location.href;
  window.history.replaceState(null, '', '/?managed=1');
  const shadowDom = { plugins: true, portals: false } as const;
  const provider = {
    storageKey: 'classic-shadow',
    canCancel: false,
    listSessions: vi.fn().mockResolvedValue({ sessions: [] }),
  } as unknown as ManagedAgentProvider;
  try {
    const { container, rerender } = renderApp({
      managedAgentProvider: provider,
      language: 'en',
      theme: 'light',
      shadowDom,
    });
    await flush();
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="open-plugins"]')!
        .click();
    });
    await flush();
    const mount = () =>
      container
        .querySelector('[data-testid="inline-panel"]')!
        .querySelector('[data-web-shell-shadow-host="plugins"]')!
        .shadowRoot!.querySelector('[data-web-shell-shadow-root="plugins"]')!;
    expect(mount().classList.contains(styles.classicLight)).toBe(false);

    rerender({
      managedAgentProvider: provider,
      language: 'en',
      theme: 'light',
      lightThemeVariant: 'classic',
      shadowDom,
    });
    expect(mount().classList.contains(styles.classicLight)).toBe(true);

    rerender({
      managedAgentProvider: provider,
      language: 'en',
      theme: 'dark',
      lightThemeVariant: 'classic',
      shadowDom,
    });
    expect(mount().classList.contains('dark')).toBe(true);
    expect(mount().classList.contains(styles.classicLight)).toBe(false);
  } finally {
    window.history.replaceState(null, '', previousUrl);
  }
});
