/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  countLocalSessionLlmRecordLines,
  readLocalSessionLlmRecords,
  resolveSessionTelemetryFilePath,
} from './local-session-llm-store.js';

describe('local-session-llm-store', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it('counts only lines the reader does not treat as whitespace-only', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'qwen-local-store-'));
    dirs.push(dir);
    const filePath = resolveSessionTelemetryFilePath(dir, 'sess-blank')!;

    await writeFile(filePath, '\u00a0\u000b\f\n', 'utf8');
    expect(await countLocalSessionLlmRecordLines(dir, 'sess-blank')).toBe(0);
    expect(
      (await readLocalSessionLlmRecords(dir, 'sess-blank')).records,
    ).toEqual([]);

    const record = {
      v: 1,
      executionId: 'exec-1',
      sessionId: 'sess-blank',
      source: 'main',
      model: 'qwen3-coder-plus',
      startedAt: 1_700_000_000_000,
      at: 1_700_000_000_100,
      durationMs: 100,
      outcome: 'success',
    };
    await writeFile(
      filePath,
      `${JSON.stringify(record)}\n\ufeff\u3000\n`,
      'utf8',
    );
    expect(await countLocalSessionLlmRecordLines(dir, 'sess-blank')).toBe(1);
    expect(
      (await readLocalSessionLlmRecords(dir, 'sess-blank')).records.map(
        (r) => r.executionId,
      ),
    ).toEqual(['exec-1']);
  });
});
