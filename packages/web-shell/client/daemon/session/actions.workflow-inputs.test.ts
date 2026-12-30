/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  createActionsHarness,
  createMockSession,
} from '../../test/daemon-session-actions';

describe('saved workflow inputs', () => {
  it('refuses explicit args without session support instead of starting without them', async () => {
    const session = createMockSession('session-a');
    const { actions } = createActionsHarness({ session });
    await expect(actions.runSavedWorkflow('deep-review', null)).rejects.toThrow(
      /does not support/,
    );
    await expect(
      actions.runSavedWorkflow('deep-review', undefined, { maxAgents: 1 }),
    ).rejects.toThrow(/does not support/);
    expect(session.client.sessionWorkflowTaskAction).not.toHaveBeenCalled();
  });

  it.each([null, false, 0, '', { items: [1, 'two'] }])(
    'forwards saved workflow args %j',
    async (args) => {
      const session = createMockSession('session-a');
      session.client.sessionWorkflowTaskAction.mockResolvedValueOnce({
        changed: true,
      });
      const { actions } = createActionsHarness({
        session,
        connection: {
          status: 'connected',
          workspaceCwd: '/workspace',
          supportedCommands: {
            v: 1,
            sessionId: 'session-a',
            availableCommands: [],
            availableSkills: [],
            workflowToolFeatures: {
              sourceRef: true,
              agentStepId: true,
              workflowStepId: true,
              runSavedArgs: true,
              runSavedBudget: true,
            },
          },
        },
      });
      await actions.runSavedWorkflow('deep-review', args);
      expect(session.client.sessionWorkflowTaskAction).toHaveBeenCalledWith(
        'session-a',
        'deep-review',
        'run-saved',
        'client-session-a',
        { args },
      );
      session.client.sessionWorkflowTaskAction.mockResolvedValueOnce({
        changed: true,
      });
      await actions.runSavedWorkflow('deep-review', args, { maxAgents: 1 });
      expect(session.client.sessionWorkflowTaskAction).toHaveBeenLastCalledWith(
        'session-a',
        'deep-review',
        'run-saved-with-budget',
        'client-session-a',
        { args, budget: { maxAgents: 1 } },
      );
    },
  );
});
