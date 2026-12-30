/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */
import type { Config } from '@qwen-code/qwen-code-core';
import { ARGS_MAX_DEPTH } from '@qwen-code/qwen-code-core/agents/runtime/workflow-sandbox.js';
import { workflowPreflightError } from '@qwen-code/qwen-code-core/agents/runtime/workflow-preflight.js';
import { scanWorkflowScriptShape } from '@qwen-code/qwen-code-core/agents/runtime/workflow-script-shape.js';
import {
  resolveWorkflowSizeCaps,
  resolveWorkflowSizeGuidelineSetting,
} from '@qwen-code/qwen-code-core/agents/runtime/workflow-size.js';
import { workflowModels } from './workflow-run-budget.js';

export function workflowPreview(
  config: Config,
  script: string,
  stripped: string,
) {
  const caps = resolveWorkflowSizeCaps(
    config.getWorkflowSizeGuideline?.() ??
      resolveWorkflowSizeGuidelineSetting(undefined),
  );
  const shape = scanWorkflowScriptShape(stripped);
  const error = workflowPreflightError(script);
  return {
    ...(error ? { error } : {}),
    ...(shape.rows.some((row) => row.kind !== 'step')
      ? { fanOut: true as const }
      : {}),
    agentCallSites: shape.agentCalls,
    argsMaxDepth: ARGS_MAX_DEPTH,
    warningAgents: caps.agentCap,
    warningTokens: caps.tokenCap,
    defaultModels: workflowModels(config),
  };
}
