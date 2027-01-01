/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { SESSION_SUB_SESSION_CAPABILITIES_META_KEY } from '@qwen-code/acp-protocol/child/meta-keys.js';
import type { Config, LocalSubSessionPolicy } from '@qwen-code/qwen-code-core';

export function parseSubSessionPolicy(
  params: { _meta?: unknown },
  trustedParent: boolean,
): LocalSubSessionPolicy | undefined {
  if (!trustedParent) return undefined;
  const meta =
    params._meta && typeof params._meta === 'object'
      ? (params._meta as Record<string, unknown>)
      : undefined;
  const value = meta?.[SESSION_SUB_SESSION_CAPABILITIES_META_KEY];
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Number.isSafeInteger(
      (value as Record<string, unknown>)['remainingDepth'],
    ) ||
    ((value as Record<string, unknown>)['remainingDepth'] as number) < 0 ||
    typeof (value as Record<string, unknown>)['worktreeIsolation'] !== 'boolean'
  ) {
    return undefined;
  }
  return {
    remainingDepth: (value as Record<string, unknown>)[
      'remainingDepth'
    ] as number,
    worktreeIsolation: (value as Record<string, unknown>)[
      'worktreeIsolation'
    ] as boolean,
  };
}

export function applySubSessionPolicyFromMeta(
  config: Pick<Config, 'setLocalSubSessionPolicy'>,
  params: { _meta?: unknown },
  trustedParent: boolean,
): void {
  const policy = parseSubSessionPolicy(params, trustedParent);
  if (policy) {
    config.setLocalSubSessionPolicy?.(policy);
  }
}
