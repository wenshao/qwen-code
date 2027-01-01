/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import type {
  Config,
  LocalSubSessionCapabilities,
  LocalSubSessionPolicy,
} from '../config/config.js';
import { ToolMode } from '../tools/code-mode.js';
import { ToolNames } from '../tools/tool-names.js';
import { getMainSessionBaseSystemPrompt, LlmClient } from './client.js';

type Harness = {
  config: Config;
  chat: { setSystemInstruction: ReturnType<typeof vi.fn> };
  getMainSessionSystemInstruction(): string;
  refreshSystemInstruction(): Promise<void>;
};

function makeHarness(options: {
  spawner?: boolean;
  declared: string[];
  deferred?: string[];
  agentReachable?: boolean;
  toolMode?: ToolMode;
  sourceType?: string;
  localSubSessionPolicy?: LocalSubSessionPolicy;
  chatRecording?: boolean;
}) {
  let localSubSessionReachable = false;
  let localSubSessionCapabilities: LocalSubSessionCapabilities | undefined;
  let spawner: unknown = options.spawner ? vi.fn() : undefined;
  const declaredSnapshot = new Set(options.declared);
  const registry = {
    warmAll: vi.fn().mockResolvedValue(undefined),
    getFunctionDeclarations: vi.fn(() =>
      options.declared.map((name) => ({ name })),
    ),
    getDeferredToolSummary: vi.fn(() =>
      (options.deferred ?? []).map((name) => ({ name, description: name })),
    ),
  };
  const setPromptLocalSubSessionReachable = vi.fn((reachable: boolean) => {
    localSubSessionReachable = reachable;
  });
  const setPromptLocalSubSessionCapabilities = vi.fn(
    (capabilities: LocalSubSessionCapabilities | undefined) => {
      localSubSessionCapabilities = capabilities;
    },
  );
  const config = {
    getModel: () => 'gpt-4',
    getSystemPrompt: () => undefined,
    getOutputStyle: () => undefined,
    getExperimentalZedIntegration: () => true,
    isInteractive: () => true,
    isTodoWriteEnabled: () => false,
    getCodeModeOnly: () => options.toolMode === ToolMode.CodeModeOnly,
    getToolMode: () => options.toolMode ?? ToolMode.Direct,
    getToolRegistry: () => registry,
    getSubSessionSpawner: () => spawner,
    getSessionSourceType: () => options.sourceType,
    getLocalSubSessionPolicy: () => options.localSubSessionPolicy,
    getChatRecordingService: () =>
      options.chatRecording === false ? undefined : {},
    getPromptToolSnapshot: () => declaredSnapshot,
    getPromptAgentReachable: () => options.agentReachable ?? true,
    getPromptLocalSubSessionReachable: () => localSubSessionReachable,
    setPromptLocalSubSessionReachable,
    getPromptLocalSubSessionCapabilities: () => localSubSessionCapabilities,
    setPromptLocalSubSessionCapabilities,
  } as unknown as Config;

  const client = Object.create(LlmClient.prototype) as Harness;
  client.config = config;
  client.chat = { setSystemInstruction: vi.fn() };
  client.getMainSessionSystemInstruction = () =>
    getMainSessionBaseSystemPrompt(config);

  return {
    client,
    chat: client.chat,
    registry,
    setPromptLocalSubSessionReachable,
    setPromptLocalSubSessionCapabilities,
    setSpawner: (next: unknown) => {
      spawner = next;
    },
  };
}

describe('LlmClient local sub-session orchestration gating', () => {
  it('enables daemon orchestration when create_sub_session is bridge-reachable with a spawner', async () => {
    const { client, chat } = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [ToolNames.CREATE_SUB_SESSION],
    });

    await client.refreshSystemInstruction();

    const instruction = chat.setSystemInstruction.mock.calls[0]?.[0] as string;
    expect(instruction).toContain('Prefer create_sub_session');
    expect(instruction).toContain('isolation: "worktree"');
    expect(instruction).toContain('notifyOnCompletion: true');
    expect(instruction).toContain('baseSessionId or baseRef');
  });

  it('enables daemon orchestration when create_sub_session is directly declared with a spawner', async () => {
    const { client, chat } = makeHarness({
      spawner: true,
      declared: [ToolNames.CREATE_SUB_SESSION],
    });

    await client.refreshSystemInstruction();

    const instruction = chat.setSystemInstruction.mock.calls[0]?.[0] as string;
    expect(instruction).toContain('Prefer create_sub_session');
  });

  it('keeps daemon flags out when no local spawner exists (e.g. Hosted or plain CLI)', async () => {
    const { client, chat, registry } = makeHarness({
      spawner: false,
      declared: [ToolNames.CREATE_SUB_SESSION],
      agentReachable: false,
    });

    await client.refreshSystemInstruction();

    const instruction = chat.setSystemInstruction.mock.calls[0]?.[0] as string;
    expect(instruction).toContain('**Task Orchestration:**');
    expect(instruction).not.toContain('isolation: "worktree"');
    expect(instruction).not.toContain('notifyOnCompletion');
    expect(registry.getFunctionDeclarations).not.toHaveBeenCalled();
  });

  it('blocks deferred reachability and leaves CodeModeOnly prompts untouched', async () => {
    const {
      client,
      chat,
      setPromptLocalSubSessionReachable,
      setPromptLocalSubSessionCapabilities,
    } = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [ToolNames.CREATE_SUB_SESSION],
      toolMode: ToolMode.CodeModeOnly,
    });

    await client.refreshSystemInstruction();

    expect(setPromptLocalSubSessionReachable).toHaveBeenCalledWith(false);
    expect(setPromptLocalSubSessionCapabilities).toHaveBeenCalledWith(
      undefined,
    );
    const instruction = chat.setSystemInstruction.mock.calls[0]?.[0] as string;
    expect(instruction).not.toContain('**Task Orchestration:**');

    const directCodeMode = makeHarness({
      spawner: true,
      declared: [ToolNames.EXEC, ToolNames.CREATE_SUB_SESSION],
      toolMode: ToolMode.CodeModeOnly,
    });
    await directCodeMode.client.refreshSystemInstruction();
    expect(
      directCodeMode.chat.setSystemInstruction.mock.calls[0]?.[0] as string,
    ).not.toContain('**Task Orchestration:**');
  });

  it('stops recommending create_sub_session when nesting depth cap is reached, but keeps it when deeper nesting is allowed', async () => {
    const capped = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [ToolNames.CREATE_SUB_SESSION],
      sourceType: 'sub_session',
      localSubSessionPolicy: { remainingDepth: 0, worktreeIsolation: true },
    });
    await capped.client.refreshSystemInstruction();
    expect(capped.setPromptLocalSubSessionReachable).toHaveBeenCalledWith(
      false,
    );
    const cappedPrompt = capped.chat.setSystemInstruction.mock
      .calls[0]?.[0] as string;
    expect(cappedPrompt).not.toContain('**Task Orchestration:**');
    expect(cappedPrompt).not.toContain('Prefer create_sub_session');

    const deeper = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [ToolNames.CREATE_SUB_SESSION],
      sourceType: 'sub_session',
      localSubSessionPolicy: { remainingDepth: 1, worktreeIsolation: true },
    });
    await deeper.client.refreshSystemInstruction();
    expect(deeper.setPromptLocalSubSessionReachable).toHaveBeenCalledWith(true);
    const deeperPrompt = deeper.chat.setSystemInstruction.mock
      .calls[0]?.[0] as string;
    expect(deeperPrompt).toContain('Prefer create_sub_session');
    expect(deeperPrompt).toContain('isolation: "worktree"');
  });

  it('omits worktree and stacking guidance in standalone sessions while keeping delegation guidance', async () => {
    const { client, chat } = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [ToolNames.CREATE_SUB_SESSION],
      sourceType: 'standalone',
      localSubSessionPolicy: { remainingDepth: 1, worktreeIsolation: false },
    });

    await client.refreshSystemInstruction();

    const instruction = chat.setSystemInstruction.mock.calls[0]?.[0] as string;
    expect(instruction).toContain('Prefer create_sub_session');
    expect(instruction).toContain('notifyOnCompletion: true');
    expect(instruction).toContain(
      'Do not pass isolation: "worktree", baseSessionId, or baseRef in this session.',
    );
    expect(instruction).not.toContain('Prefer isolation: "worktree"');
    expect(instruction).not.toContain('verify the upstream commit first');
  });

  it('recommends completion: "first-turn" instead of notifyOnCompletion when chat recording is disabled', async () => {
    const { client, chat } = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [ToolNames.CREATE_SUB_SESSION],
      chatRecording: false,
    });

    await client.refreshSystemInstruction();

    const instruction = chat.setSystemInstruction.mock.calls[0]?.[0] as string;
    expect(instruction).toContain('Prefer create_sub_session');
    expect(instruction).toContain('isolation: "worktree"');
    expect(instruction).toContain('completion: "first-turn"');
    expect(instruction).not.toContain('notifyOnCompletion: true');
  });

  it('does not enable daemon orchestration when create_sub_session is disabled or bridge is incomplete', async () => {
    const disabled = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [],
    });
    await disabled.client.refreshSystemInstruction();
    expect(
      disabled.chat.setSystemInstruction.mock.calls[0]?.[0] as string,
    ).not.toContain('Prefer create_sub_session');

    const noBridge = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH],
      deferred: [ToolNames.CREATE_SUB_SESSION],
    });
    await noBridge.client.refreshSystemInstruction();
    expect(
      noBridge.chat.setSystemInstruction.mock.calls[0]?.[0] as string,
    ).not.toContain('Prefer create_sub_session');
  });

  it('clears daemon orchestration if the spawner is removed before a refresh', async () => {
    const { client, chat, setSpawner } = makeHarness({
      spawner: true,
      declared: [ToolNames.TOOL_SEARCH, ToolNames.TOOL_CALL],
      deferred: [ToolNames.CREATE_SUB_SESSION],
    });

    await client.refreshSystemInstruction();
    expect(chat.setSystemInstruction.mock.calls[0]?.[0] as string).toContain(
      'Prefer create_sub_session',
    );

    setSpawner(undefined);
    await client.refreshSystemInstruction();
    expect(
      chat.setSystemInstruction.mock.calls[1]?.[0] as string,
    ).not.toContain('Prefer create_sub_session');
  });
});
