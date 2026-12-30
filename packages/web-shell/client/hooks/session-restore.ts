/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import type { DaemonWorkspaceContextValue } from '../daemon/workspace/types';

export function restoreDigest(...parts: (string | undefined)[]) {
  return bytesToHex(sha256(JSON.stringify(parts)));
}

export function daemonRestoreScope(
  runtime: Pick<DaemonWorkspaceContextValue, 'baseUrl' | 'token'>,
) {
  return restoreDigest(
    runtime.baseUrl || window.location.origin,
    runtime.token,
  );
}

export function sessionRestoreScope(
  runtime: DaemonWorkspaceContextValue,
  cwd: string | undefined,
  sessionId: string,
) {
  if (
    cwd !== undefined &&
    !runtime.capabilities?.workspaces?.some(
      (ws) => ws.cwd === cwd && ws.trusted,
    )
  )
    return undefined;
  return restoreDigest(daemonRestoreScope(runtime), cwd, sessionId);
}
