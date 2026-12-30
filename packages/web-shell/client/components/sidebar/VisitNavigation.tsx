/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { ArrowLeftIcon, ArrowRightIcon } from 'lucide-react';
import { useI18n } from '../../i18n';
import { Button } from '../ui/button';
import type { useVisitNavigation } from './use-visit-navigation';

export function VisitNavigation({
  visible,
  back,
  forward,
}: ReturnType<typeof useVisitNavigation>) {
  const { t } = useI18n();
  if (!visible) return null;
  return (
    <div className="flex items-center gap-1 px-2 text-muted-foreground">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={t('sidebar.visitBack')}
        aria-label={t('sidebar.visitBack')}
        disabled={!back}
        onClick={back}
      >
        <ArrowLeftIcon aria-hidden className="rtl:rotate-180" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={t('sidebar.visitForward')}
        aria-label={t('sidebar.visitForward')}
        disabled={!forward}
        onClick={forward}
      >
        <ArrowRightIcon aria-hidden className="rtl:rotate-180" />
      </Button>
    </div>
  );
}
