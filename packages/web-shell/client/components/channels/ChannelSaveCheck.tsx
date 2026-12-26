/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { XIcon } from 'lucide-react';
import type {
  DaemonChannelEventsSnapshot,
  DaemonChannelRuntimeState,
} from '@qwen-code/sdk/daemon';
import { useI18n } from '../../i18n';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../ui/alert';
import { Button } from '../ui/button';

export interface SavedChannel {
  workspaceCwd: string;
  name: string;
  type: string;
  outboundOnly?: boolean;
  at: number;
}

export function ChannelSaveCheck({
  saved,
  state,
  journal,
  journalLoading,
  unavailable,
  onDismiss,
}: {
  saved: SavedChannel;
  state?: DaemonChannelRuntimeState['state'];
  journal?: DaemonChannelEventsSnapshot;
  journalLoading: boolean;
  unavailable: boolean;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = close.current;
    const frame = window.requestAnimationFrame(() => {
      button?.focus({ preventScroll: true });
      button
        ?.closest('[role="status"]')
        ?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const sendOnly = saved.outboundOnly || saved.type.endsWith('-webhook');
  // No server save timestamp: use the first fresh read as a conservative
  // watermark. Keep observations even when the shared window rolls over.
  const [progress, setProgress] = useState({
    last: journal,
    pending: journalLoading,
    ready: false,
    excluded: new Set<number>(),
    received: false,
    sent: false,
  });
  if (!journalLoading && (progress.pending || progress.last !== journal)) {
    const next = { ...progress, last: journal, pending: false };
    if (journal && !unavailable && !progress.pending) {
      const now = Date.now();
      next.excluded = new Set();
      for (const event of journal.events) {
        if (event.channel !== saved.name) continue;
        const at = Date.parse(event.at);
        if (!(at > saved.at)) continue;
        if (!progress.ready || at > now || progress.excluded.has(at)) {
          next.excluded.add(at);
          continue;
        }
        if (event.type === 'inbound' && event.outcome === 'accepted')
          next.received = true;
        if (event.type === 'outbound' && event.outcome === 'posted')
          next.sent = true;
      }
      next.ready = true;
    }
    setProgress(next);
  }
  const { received, sent, ready } = progress;

  let next: string | undefined;
  if (!state || state === 'starting') next = 'refresh';
  else if (state === 'stopped') next = 'start';
  else if (state !== 'connected') next = 'inspect';
  else if (ready && !unavailable && journal) {
    if (!sendOnly && !received) next = 'message';
    else if (!sent) next = 'destination';
  }
  return (
    <Alert role="status" className="scroll-mt-4 [overflow-wrap:anywhere]">
      <AlertTitle>
        {t('channels.check.saved')} · <bdi>{saved.name}</bdi>
        {state &&
          ` · ${t(sendOnly && state === 'connected' ? 'channels.status.readyToSend' : `channels.status.${state}`)}`}
      </AlertTitle>
      <AlertDescription>
        {next && <div>{t(`channels.check.${next}`)}</div>}
        {unavailable || (!journal && !journalLoading) ? (
          <div>{t('channels.check.unavailable')}</div>
        ) : !ready ? (
          state === 'connected' && <div>{t('common.loading')}</div>
        ) : (
          <>
            {!sendOnly && received && <div>{t('channels.check.received')}</div>}
            {sent && <div>{t('channels.check.sent')}</div>}
          </>
        )}
      </AlertDescription>
      <AlertAction>
        <Button
          ref={close}
          variant="ghost"
          size="icon-sm"
          aria-label={t('common.close')}
          onClick={onDismiss}
        >
          <XIcon />
        </Button>
      </AlertAction>
    </Alert>
  );
}
