/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  resolveInboxModelPoolCandidate,
  type InboxModelPoolModelState,
} from './model-pool.js';
import type { InboxAgentModelPool } from '@qwen-code/settings/config/serve-inbox-agent-schema.js';

const flashPool: InboxAgentModelPool = {
  id: 'flash',
  name: 'Flash maintenance',
  purpose: 'pr-review',
  costTier: 'flash',
  members: [
    {
      modelServiceId: 'deepseek-v4.1-flash-1214',
      reasoningEffort: 'medium',
      enabled: true,
    },
    {
      modelServiceId: 'kimi-k3.2-flash',
      reasoningEffort: 'low',
      enabled: true,
    },
  ],
};

function resolve(
  overrides: Partial<Parameters<typeof resolveInboxModelPoolCandidate>[1]> = {},
  states?: ReadonlyMap<string, InboxModelPoolModelState>,
) {
  return resolveInboxModelPoolCandidate([flashPool], {
    taskCategory: 'pr-review',
    authorizedPoolId: 'flash',
    authorizedModelServiceIds: flashPool.members.map(
      (member) => member.modelServiceId,
    ),
    allowFallback: true,
    modelStates: states,
    ...overrides,
  });
}

describe('resolveInboxModelPoolCandidate', () => {
  it('selects the first enabled complete model-effort pair deterministically', () => {
    expect(resolve()).toMatchObject({
      outcome: 'selected',
      poolId: 'flash',
      costTier: 'flash',
      modelServiceId: 'deepseek-v4.1-flash-1214',
      reasoningEffort: 'medium',
      candidateIndex: 0,
    });
  });

  it('falls back in member order for quota and records the reason', () => {
    const result = resolve(
      {},
      new Map([['deepseek-v4.1-flash-1214', { failure: 'quota' }]]),
    );
    expect(result).toMatchObject({
      outcome: 'selected',
      modelServiceId: 'kimi-k3.2-flash',
      reasoningEffort: 'low',
      candidateIndex: 1,
      fallbackReason: 'quota',
    });
  });

  it('does not fallback when the task disallows fallback', () => {
    expect(
      resolve(
        { allowFallback: false },
        new Map([['deepseek-v4.1-flash-1214', { failure: 'rate-limit' }]]),
      ),
    ).toMatchObject({
      outcome: 'pause',
      reason: 'no-available-candidate',
      skipped: [
        {
          modelServiceId: 'deepseek-v4.1-flash-1214',
          reason: 'rate-limit',
        },
      ],
    });
  });

  it('pauses instead of crossing to another or more expensive pool', () => {
    const highPool: InboxAgentModelPool = {
      id: 'high',
      name: 'High capability',
      purpose: 'pr-review',
      costTier: 'high',
      members: [
        {
          modelServiceId: 'gpt-6.3-astra',
          reasoningEffort: 'high',
          enabled: true,
        },
      ],
    };
    expect(
      resolveInboxModelPoolCandidate([flashPool, highPool], {
        taskCategory: 'pr-review',
        authorizedPoolId: 'flash',
        authorizedModelServiceIds: [
          ...flashPool.members.map((member) => member.modelServiceId),
          'gpt-6.3-astra',
        ],
        allowFallback: true,
        modelStates: new Map([
          ['deepseek-v4.1-flash-1214', { failure: 'service-unavailable' }],
          ['kimi-k3.2-flash', { failure: 'quota' }],
        ]),
      }),
    ).toMatchObject({
      outcome: 'pause',
      poolId: 'flash',
      reason: 'no-available-candidate',
    });
  });

  it('rejects incompatible members in stable member order', () => {
    expect(
      resolve({
        compatibility: {
          modelServiceIds: ['deepseek-v4.1-flash-1214', 'kimi-k3.2-flash'],
          reasoningEfforts: ['high'],
        },
      }),
    ).toMatchObject({
      outcome: 'pause',
      skipped: [
        {
          modelServiceId: 'deepseek-v4.1-flash-1214',
          reason: 'context-incompatible',
        },
        {
          modelServiceId: 'kimi-k3.2-flash',
          reason: 'context-incompatible',
        },
      ],
    });
  });

  it('uses health state as a same-pool fallback signal', () => {
    expect(
      resolve(
        {},
        new Map([['deepseek-v4.1-flash-1214', { health: 'unhealthy' }]]),
      ),
    ).toMatchObject({
      outcome: 'selected',
      modelServiceId: 'kimi-k3.2-flash',
      fallbackReason: 'service-unavailable',
    });
  });

  it('pauses on configuration-invalid members instead of hiding the error with fallback', () => {
    expect(
      resolve({
        authorizedModelServiceIds: ['kimi-k3.2-flash'],
      }),
    ).toMatchObject({
      outcome: 'pause',
      reason: 'no-available-candidate',
      skipped: [
        {
          modelServiceId: 'deepseek-v4.1-flash-1214',
          reason: 'config-invalid',
        },
      ],
    });
  });

  it('pauses for missing pool, category mismatch and malformed pool', () => {
    expect(
      resolveInboxModelPoolCandidate([], {
        taskCategory: 'pr-review',
        authorizedPoolId: 'flash',
        authorizedModelServiceIds: [],
        allowFallback: true,
      }),
    ).toEqual({ outcome: 'pause', reason: 'config-invalid', skipped: [] });
    expect(resolve({ taskCategory: 'merge-conflict' })).toMatchObject({
      outcome: 'pause',
      reason: 'task-category-mismatch',
    });
    expect(
      resolveInboxModelPoolCandidate([{ ...flashPool, members: [] }], {
        taskCategory: 'pr-review',
        authorizedPoolId: 'flash',
        authorizedModelServiceIds: [],
        allowFallback: true,
      }),
    ).toMatchObject({ outcome: 'pause', reason: 'config-invalid' });
  });
});
