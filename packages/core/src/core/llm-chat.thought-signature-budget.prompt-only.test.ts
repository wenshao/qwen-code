/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { GenerateContentResponse } from '@google/genai';
import {
  computeRecoveryPromptEstimate,
  reportedPromptSource,
} from './llm-chat-window-budget.js';
import { estimatePromptTokens } from '../services/tokenEstimation.js';
import { clampOutputTokensToWindow } from './tokenLimits.js';
import { AuthType } from '../utils/auth-type.js';
import { content, userText } from '../test-utils/model-fixtures.js';

describe('computeRecoveryPromptEstimate prompt-only usage', () => {
  it('anchors Anthropic recovery on fresh prompt usage instead of walking signed history', () => {
    const recoveryUserContent = userText('continue');
    const signature = `gAAAAAB${'s'.repeat(4_000_000)}`;
    const history = [
      userText('earlier turn'),
      content(
        'model',
        { text: 'old reasoning', thought: true, thoughtSignature: signature },
        { text: 'visible reply' },
      ),
    ];
    const result = computeRecoveryPromptEstimate({
      recoveryUserContent,
      lastResponseReportedUsage: true,
      lastPromptTokenCount: 25_000,
      lastOutputTokenCount: 0,
      imageTokenEstimate: 1_200,
      authType: AuthType.USE_ANTHROPIC,
      lastResponseOutputParts: [{ text: 'x'.repeat(8_000) }],
      getRecoveryContents: () => history,
    });
    const expected = estimatePromptTokens(
      [],
      recoveryUserContent,
      25_000,
      2_000,
      1_200,
      true,
      AuthType.USE_ANTHROPIC,
    );
    expect(result).toBe(expected);
    expect(result).toBeLessThan(30_000);
    expect(clampOutputTokensToWindow(64_000, 65_536, result)).toBeGreaterThan(
      1,
    );
  });

  it('tracks prompt vs total usage anchors without double-billing output', () => {
    const source = (usageMetadata: Record<string, number>) =>
      reportedPromptSource({
        usageMetadata,
      } as unknown as GenerateContentResponse);
    expect(source({ promptTokenCount: 25_000, totalTokenCount: 35_000 })).toBe(
      'prompt',
    );
    expect(source({ totalTokenCount: 21_000 })).toBe('total');
    expect(source({ promptTokenCount: 0, totalTokenCount: 1 })).toBeUndefined();
    expect(source({ promptTokenCount: Number.NaN, totalTokenCount: 2 })).toBe(
      'total',
    );
    expect(source({ candidatesTokenCount: 5 })).toBeUndefined();

    const recoveryUserContent = userText('continue');
    const result = computeRecoveryPromptEstimate({
      recoveryUserContent,
      lastResponseReportedUsage: true,
      lastPromptTokenCount: 45_000,
      lastOutputTokenCount: 0,
      imageTokenEstimate: 1_200,
      authType: AuthType.USE_ANTHROPIC,
      lastResponseOutputParts: [{ text: 'x'.repeat(160_000) }],
      lastPromptTokenCountIncludesOutput: true,
      getRecoveryContents: () => [],
    });
    expect(result).toBe(
      estimatePromptTokens(
        [],
        recoveryUserContent,
        45_000,
        0,
        1_200,
        true,
        AuthType.USE_ANTHROPIC,
      ),
    );
    expect(clampOutputTokensToWindow(64_000, 65_536, result)).toBeGreaterThan(
      5_000,
    );

    const signedOutput = {
      text: 'r'.repeat(8_000),
      thought: true as const,
      thoughtSignature: `gAAAAAB${'g'.repeat(40_000)}`,
    };
    const signatureTokens = Math.ceil(signedOutput.thoughtSignature.length / 4);
    const withSentSignature = computeRecoveryPromptEstimate({
      recoveryUserContent,
      lastResponseReportedUsage: true,
      lastPromptTokenCount: 45_000,
      lastOutputTokenCount: 0,
      imageTokenEstimate: 1_200,
      authType: AuthType.USE_ANTHROPIC,
      lastResponseOutputParts: [signedOutput],
      lastPromptTokenCountIncludesOutput: true,
      getRecoveryContents: () => [],
    });
    expect(withSentSignature).toBe(
      estimatePromptTokens(
        [],
        recoveryUserContent,
        45_000,
        signatureTokens,
        1_200,
        true,
        AuthType.USE_ANTHROPIC,
      ),
    );
  });
});
