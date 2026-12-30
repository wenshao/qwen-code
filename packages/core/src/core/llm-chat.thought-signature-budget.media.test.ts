/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { Part } from '@google/genai';
import { computeRecoveryPromptEstimate } from './llm-chat-window-budget.js';
import {
  estimatePartChars,
  replaceImagesPricedAboveFlat,
} from '../services/compactionInputSlimming.js';
import {
  estimateContentTokens,
  estimatePromptTokens,
} from '../services/tokenEstimation.js';
import { AuthType } from '../utils/auth-type.js';
import { content, userText } from '../test-utils/model-fixtures.js';

describe('computeRecoveryPromptEstimate media signatures', () => {
  const signature = `gAAAAAB${'g'.repeat(40_000)}`;
  const mediaPart: Part = {
    thought: true,
    inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' },
    thoughtSignature: signature,
  };
  const recoveryUserContent = userText('continue');

  it('prices a wire-sent signature on media output parts', () => {
    const result = computeRecoveryPromptEstimate({
      recoveryUserContent,
      lastResponseReportedUsage: true,
      lastPromptTokenCount: 20_000,
      lastOutputTokenCount: 1,
      imageTokenEstimate: 1_200,
      authType: AuthType.USE_GEMINI,
      lastResponseOutputParts: [mediaPart],
      getRecoveryContents: () => [],
    });
    const expectedOutput = 1_200 + Math.ceil(signature.length / 4);
    expect(
      estimateContentTokens(
        [{ role: 'model', parts: [mediaPart] }],
        1_200,
        undefined,
        AuthType.USE_GEMINI,
      ),
    ).toBe(expectedOutput);
    expect(result).toBe(
      estimatePromptTokens(
        [],
        recoveryUserContent,
        20_000,
        expectedOutput,
        1_200,
        true,
        AuthType.USE_GEMINI,
      ),
    );
  });

  it('does not price an unsent media signature and reaches the sent-signature branch', () => {
    expect(
      estimatePartChars(mediaPart, 1_600, undefined, AuthType.USE_ANTHROPIC),
    ).toBe(6_400);
    const unsent = computeRecoveryPromptEstimate({
      recoveryUserContent,
      lastResponseReportedUsage: true,
      lastPromptTokenCount: 20_000,
      lastOutputTokenCount: 1,
      imageTokenEstimate: 1_200,
      authType: AuthType.USE_ANTHROPIC,
      lastResponseOutputParts: [mediaPart],
      getRecoveryContents: () => [],
    });
    expect(unsent).toBe(
      estimatePromptTokens(
        [],
        recoveryUserContent,
        20_000,
        1_200,
        1_200,
        true,
        AuthType.USE_ANTHROPIC,
      ),
    );

    const trusted = computeRecoveryPromptEstimate({
      recoveryUserContent,
      lastResponseReportedUsage: true,
      lastPromptTokenCount: 20_000,
      lastOutputTokenCount: 1_290,
      imageTokenEstimate: 1_200,
      authType: AuthType.USE_GEMINI,
      lastResponseOutputParts: [mediaPart],
      getRecoveryContents: () => [],
    });
    expect(trusted).toBe(
      estimatePromptTokens(
        [],
        recoveryUserContent,
        20_000,
        1_290 + Math.ceil(signature.length / 4),
        1_200,
        true,
        AuthType.USE_GEMINI,
      ),
    );
  });

  it('resolves the Responses replay dialect from baseUrl', () => {
    const plaintextPart: Part = {
      text: 'reasoning',
      thought: true,
      thoughtSignature: JSON.stringify({ id: 'rs_1', plaintext: true }),
    };
    const estimateFor = (baseUrl: string) =>
      computeRecoveryPromptEstimate({
        recoveryUserContent,
        lastResponseReportedUsage: true,
        lastPromptTokenCount: 20_000,
        lastOutputTokenCount: 1,
        imageTokenEstimate: 1_200,
        authType: AuthType.USE_OPENAI_RESPONSES,
        baseUrl,
        lastResponseOutputParts: [plaintextPart],
        getRecoveryContents: () => [],
      });
    const openai = estimateFor('https://api.openai.com/v1');
    const dashscope = estimateFor(
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
    );
    expect(dashscope - openai).toBe(
      Math.ceil(plaintextPart.thoughtSignature!.length / 4),
    );
  });

  it('keeps flat-priced signed media in replaceImagesPricedAboveFlat', () => {
    const { history, pricedAboveFlat } = replaceImagesPricedAboveFlat(
      [content('user', mediaPart)],
      1_600,
    );
    expect(pricedAboveFlat).toBe(0);
    expect(history[0]!.parts![0]).toBe(mediaPart);
  });
});
