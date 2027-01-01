/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import './__tests__/acp-agent-mocks.js';
import {
  bootAcpAgent,
  makeSessionSettings,
  setupSessionMocks,
} from './__tests__/acp-agent-fixture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DESKTOP_PROJECT_CAPABILITY,
  PRIVATE_PARENT_CAPABILITY_META_KEY,
  SESSION_SUB_SESSION_CAPABILITIES_META_KEY,
} from '@qwen-code/acp-protocol/child/meta-keys.js';
import { loadSettings } from '@qwen-code/settings/config/settings.js';
import { registerCreateSubSessionTool } from './session/Session.js';

const TRUSTED_CAP = 'trusted-desktop-cap';

async function bootDesktopCapableAgent(trusted: boolean) {
  const settings = makeSessionSettings();
  vi.mocked(loadSettings).mockReturnValue(settings);
  const { agent, agentPromise } = await bootAcpAgent(
    trusted ? { privateParentCapability: TRUSTED_CAP } : undefined,
  );
  await agent.initialize({
    clientCapabilities: {
      _meta: {
        [DESKTOP_PROJECT_CAPABILITY]: true,
      },
    },
    ...(trusted
      ? { _meta: { [PRIVATE_PARENT_CAPABILITY_META_KEY]: TRUSTED_CAP } }
      : {}),
  });
  return { agent, agentPromise };
}

async function setupDesktopSessionMocks(sessionId: string) {
  const innerConfig = await setupSessionMocks(sessionId);
  const tools = new Map<string, unknown>();
  Object.assign(innerConfig, {
    getPermissionManager: vi.fn().mockReturnValue(null),
    getToolRegistry: vi.fn().mockReturnValue({
      getTool: vi.fn((name: string) => tools.get(name)),
      hasToolOrFactory: vi.fn((name: string) => tools.has(name)),
      registerTool: vi.fn((tool: { name: string }) => {
        tools.set(tool.name, tool);
      }),
      registerPermissionDeferredFactory: vi.fn(),
    }),
  });
  return innerConfig;
}

describe('QwenAgent desktop batched tool registration and sub-session policy meta', () => {
  beforeEach(() => {
    vi.stubEnv('QWEN_CODE_SERVE', '');
    vi.mocked(registerCreateSubSessionTool).mockReset();
    vi.mocked(registerCreateSubSessionTool).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(registerCreateSubSessionTool).mockReset();
    vi.mocked(registerCreateSubSessionTool).mockResolvedValue(undefined);
  });

  it('calls setTools once then refreshes reminder and system instruction when subChanged is true on the desktop batched path', async () => {
    const innerConfig = await setupDesktopSessionMocks('desktop-sub-changed');
    vi.mocked(registerCreateSubSessionTool).mockResolvedValueOnce(true);

    const { agent } = await bootDesktopCapableAgent(true);
    await agent.newSession({ cwd: '/tmp', mcpServers: [] });

    expect(registerCreateSubSessionTool).toHaveBeenCalledWith(innerConfig, {
      deferSetTools: true,
    });
    const llmClient = innerConfig.getLlmClient();
    expect(llmClient.setTools).toHaveBeenCalledTimes(1);
    expect(llmClient.refreshStartupContextReminder).toHaveBeenCalledTimes(1);
    expect(llmClient.refreshSystemInstruction).toHaveBeenCalledTimes(1);
    expect(llmClient.setTools.mock.invocationCallOrder[0]).toBeLessThan(
      llmClient.refreshStartupContextReminder.mock.invocationCallOrder[0]!,
    );
    expect(llmClient.setTools.mock.invocationCallOrder[0]).toBeLessThan(
      llmClient.refreshSystemInstruction.mock.invocationCallOrder[0]!,
    );
  });

  it('skips both sub-session prompt refreshes when only the desktop tool changed', async () => {
    const innerConfig = await setupDesktopSessionMocks('desktop-only-changed');
    vi.mocked(registerCreateSubSessionTool).mockResolvedValueOnce(false);

    const { agent } = await bootDesktopCapableAgent(true);
    await agent.newSession({ cwd: '/tmp', mcpServers: [] });

    expect(registerCreateSubSessionTool).toHaveBeenCalledWith(innerConfig, {
      deferSetTools: true,
    });
    const llmClient = innerConfig.getLlmClient();
    expect(llmClient.setTools).toHaveBeenCalledTimes(1);
    expect(llmClient.refreshStartupContextReminder).not.toHaveBeenCalled();
    expect(llmClient.refreshSystemInstruction).not.toHaveBeenCalled();
  });

  it('applies daemon sub-session policy _meta only when the parent is trusted', async () => {
    const trustedConfig = await setupDesktopSessionMocks('trusted-policy');
    const trusted = await bootDesktopCapableAgent(true);
    await trusted.agent.newSession({
      cwd: '/tmp',
      mcpServers: [],
      _meta: {
        [SESSION_SUB_SESSION_CAPABILITIES_META_KEY]: {
          remainingDepth: 0,
          worktreeIsolation: false,
        },
      },
    });
    expect(trustedConfig.setLocalSubSessionPolicy).toHaveBeenCalledWith({
      remainingDepth: 0,
      worktreeIsolation: false,
    });

    const untrustedConfig = await setupDesktopSessionMocks('untrusted-policy');
    const untrusted = await bootDesktopCapableAgent(false);
    await untrusted.agent.newSession({
      cwd: '/tmp',
      mcpServers: [],
      _meta: {
        [SESSION_SUB_SESSION_CAPABILITIES_META_KEY]: {
          remainingDepth: 5,
          worktreeIsolation: true,
        },
      },
    });
    expect(untrustedConfig.setLocalSubSessionPolicy).not.toHaveBeenCalled();

    const malformedConfig = await setupDesktopSessionMocks('malformed-policy');
    const trustedMalformed = await bootDesktopCapableAgent(true);
    await trustedMalformed.agent.newSession({
      cwd: '/tmp',
      mcpServers: [],
      _meta: {
        [SESSION_SUB_SESSION_CAPABILITIES_META_KEY]: {
          remainingDepth: -1,
          worktreeIsolation: 'yes',
        },
      },
    });
    expect(malformedConfig.setLocalSubSessionPolicy).not.toHaveBeenCalled();
  });
});
