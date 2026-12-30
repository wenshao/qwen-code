/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, Trash2Icon } from 'lucide-react';
import { useI18n } from '../../i18n';
import { randomUUID } from '../../utils/random-uuid';
import { triggerBlobDownload } from '../artifacts/artifact-download-utils';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../ui/dialog';
import { chartMessages } from './messages';
import { reportMessages } from './report-messages';
import { ReportPublication } from './ReportPublication';
import {
  reportLabels,
  type Block,
  type ReportDocumentV1,
  type ReportTarget,
} from './session-report';
import { handleShadowDialogTab } from './shadow-dialog-tab';

type Draft = { revision: number; document: ReportDocumentV1 | null };
function valid(doc: ReportDocumentV1) {
  const fits = (s: string) => s.length <= 4000 || Array.from(s).length <= 4000;
  return (
    doc.title.trim() &&
    fits(doc.title) &&
    fits(doc.description) &&
    doc.blocks.length <= 30 &&
    doc.blocks.every(
      (b) =>
        b.title.trim() && fits(b.title) && (b.type !== 'text' || fits(b.text)),
    ) &&
    new Blob([JSON.stringify(doc)]).size <= 5 * 1024 * 1024
  );
}

export default function SessionReport({
  target,
  additions,
  paused = false,
  close,
}: {
  paused?: boolean;
  target: ReportTarget;
  additions: Block[];
  close: () => void;
}) {
  const { language, t } = useI18n();
  const [name, , text] = reportLabels[language];
  const m = reportMessages[language];
  const c = chartMessages[language];
  const { api, sessionId, isCurrent } = target;
  const [controller, setController] = useState(() => new AbortController());
  const { signal } = controller;
  const [saved, setSaved] = useState<Draft>();
  const [draft, setDraft] = useState<ReportDocumentV1>();
  const [busy, setBusy] = useState<
    'get' | 'put' | 'delete' | 'preview' | 'prepare' | 'publish'
  >();
  const [error, setError] = useState<'failed' | 'conflict' | 'limit'>();
  const [html, setHtml] = useState('');
  const [automatic, setAutomatic] = useState(false);
  const [due, setDue] = useState(0);
  const dirty = draft !== saved?.document && !!draft;
  const current = useCallback(
    () => !signal.aborted && isCurrent(),
    [signal, isCurrent],
  );
  const failure = useCallback(
    (err: unknown) => {
      if (!current()) return;
      const status =
        err instanceof Object && 'status' in err ? err.status : undefined;
      setError(
        status === 409
          ? 'conflict'
          : status === 413 || status === 400
            ? 'limit'
            : 'failed',
      );
      setBusy(undefined);
    },
    [current],
  );
  const [initialTitle] = useState(name);
  const load = useCallback(
    async (include: boolean) => {
      if (!current()) return;
      setBusy('get');
      setHtml('');
      try {
        const next = await api.get<ReportDocumentV1>(sessionId, { signal });
        if (!current()) return;
        const now = new Date().toISOString();
        const doc = next.document ?? {
          schemaVersion: 1 as const,
          id: randomUUID(),
          revision: next.revision,
          title: initialTitle,
          description: '',
          blocks: [],
          createdAt: now,
          updatedAt: now,
        };
        const incoming = include ? additions : [];
        setSaved(next);
        setDraft(
          incoming.length
            ? { ...doc, blocks: [...doc.blocks, ...incoming] }
            : doc,
        );
        setAutomatic(!!next.document && !incoming.length);
        setBusy(undefined);
        setError(undefined);
      } catch (err) {
        if (!include && current()) {
          setError('conflict');
          setBusy(undefined);
        } else failure(err);
      }
    },
    [current, api, sessionId, signal, initialTitle, additions, failure],
  );
  useLayoutEffect(() => {
    if (signal.aborted) setController(new AbortController());
    return () => controller.abort();
  }, [controller, signal]);
  useEffect(() => {
    queueMicrotask(() => void load(true));
  }, [load]);
  const save = useCallback(
    async (doc: ReportDocumentV1, revision: number) => {
      if (!current()) return;
      const document = {
        ...doc,
        revision,
        updatedAt: new Date(
          Math.max(Date.now(), Date.parse(doc.createdAt)),
        ).toISOString(),
      };
      if (!valid(document)) {
        setError('limit');
        return;
      }
      setBusy('put');
      setError(undefined);
      try {
        const result = await api.put(
          sessionId,
          { expectedRevision: revision, document },
          { signal },
        );
        if (!current()) return;
        setSaved(result);
        setDraft((latest) => (latest === doc ? result.document : latest));
        setAutomatic(true);
        setBusy(undefined);
      } catch (err) {
        failure(err);
      }
    },
    [current, api, sessionId, signal, failure],
  );
  useEffect(() => {
    if (paused || !automatic || !dirty || !draft || !saved || busy || error)
      return;
    const timer = setTimeout(
      () => void save(draft, saved.revision),
      Math.max(0, due - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [paused, automatic, dirty, draft, saved, busy, error, due, save]);
  function change(next: ReportDocumentV1, structure = false) {
    setDraft(next);
    setDue(Date.now() + (structure ? 0 : 500));
    setHtml('');
    if (error !== 'conflict') setError(undefined);
  }
  async function action(kind: 'preview' | 'delete') {
    if (!saved?.document || dirty || busy || !current()) return;
    if (kind === 'delete' && !window.confirm(m.remove)) return;
    setBusy(kind);
    setError(undefined);
    setHtml('');
    try {
      if (kind === 'delete') {
        await api.delete(sessionId, saved.revision, { signal });
        if (current()) close();
      } else {
        const result = await api.preview(sessionId, saved.revision, { signal });
        if (!current()) return;
        if (result.revision === saved.revision) setHtml(result.html);
        else setError('conflict');
        setBusy(undefined);
      }
    } catch (err) {
      failure(err);
    }
  }
  const confirmDiscard = () =>
    !dirty ||
    (!automatic && !additions.length && !due) ||
    window.confirm(m.discard);
  const field =
    'min-w-0 w-full rounded-md border bg-background px-2 py-1.5 text-base sm:text-sm';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && busy !== 'put' && busy !== 'delete' && confirmDiscard())
          close();
      }}
    >
      <DialogContent
        data-web-shell-session-report=""
        onKeyDown={handleShadowDialogTab}
        className="grid-cols-1 sm:max-w-2xl"
      >
        <div className="grid gap-1 pe-7">
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>{m.notice}</DialogDescription>
        </div>
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-destructive"
          >
            {m[error]}
            {(!saved || error === 'conflict') && (
              <Button
                disabled={paused || !!busy}
                variant="outline"
                onClick={() => {
                  if (confirmDiscard()) void load(!saved);
                }}
              >
                {saved ? m.reload : t('history.retry')}
              </Button>
            )}
          </div>
        )}
        {(paused || busy === 'get') && (
          <span role="status">{t('managed.loading')}</span>
        )}
        {draft && saved && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {dirty ? (
                <Button
                  disabled={paused || !!busy || error === 'conflict'}
                  onClick={() => void save(draft, saved.revision)}
                >
                  {busy === 'put'
                    ? t('scheduledTasks.saving')
                    : t('scheduledTasks.save')}
                </Button>
              ) : (
                <span role="status" className="text-muted-foreground">
                  {t('workflowRuns.saved')} · v{saved.revision}
                </span>
              )}
              <Button
                variant="secondary"
                disabled={paused || !!busy || dirty || error === 'conflict'}
                onClick={() => void action('preview')}
              >
                {m.preview}
              </Button>
              {html && (
                <Button
                  onClick={() => {
                    if (current())
                      triggerBlobDownload(
                        new Blob([html], { type: 'text/html;charset=utf-8' }),
                        'session-report.html',
                      );
                  }}
                >
                  {m.download}
                </Button>
              )}
            </div>
            {html && (
              <iframe
                sandbox=""
                referrerPolicy="no-referrer"
                title={m.preview}
                srcDoc={html}
                className="h-[50dvh] w-full rounded-md border"
              />
            )}
            {saved.document && !dirty && (
              <ReportPublication
                key={saved.revision}
                target={target}
                revision={saved.revision}
                blocks={draft.blocks}
                signal={signal}
                paused={
                  paused ||
                  !!error ||
                  (!!busy && busy !== 'prepare' && busy !== 'publish')
                }
                busy={
                  busy === 'prepare' || busy === 'publish' ? busy : undefined
                }
                setBusy={setBusy}
                showPreview={setHtml}
                onFailure={failure}
              />
            )}
            <fieldset
              disabled={paused || (!!busy && busy !== 'put')}
              className="grid min-w-0 grid-cols-1 gap-3"
            >
              <label>
                {m.title}
                <input
                  className={field}
                  value={draft.title}
                  onChange={(e) => change({ ...draft, title: e.target.value })}
                />
              </label>
              <label>
                {t('artifact.descriptionSection')}
                <textarea
                  className={field}
                  value={draft.description}
                  onChange={(e) =>
                    change({ ...draft, description: e.target.value })
                  }
                />
              </label>
              {!draft.blocks.length && (
                <p className="text-muted-foreground">{m.empty}</p>
              )}
              {draft.blocks.map((block, i) => {
                const update = (next: Block) =>
                  change({
                    ...draft,
                    blocks: draft.blocks.map((b) => (b === block ? next : b)),
                  });
                const move = (delta: number) => {
                  const blocks = [...draft.blocks];
                  blocks.splice(i, 1);
                  if (delta) blocks.splice(i + delta, 0, block);
                  change({ ...draft, blocks }, true);
                };
                return (
                  <section
                    key={block.id}
                    className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-2"
                  >
                    <div className="flex flex-wrap items-center gap-1">
                      <span>{i + 1}.</span>
                      <input
                        aria-label={`${m.title} ${i + 1}`}
                        className={`${field} flex-1 basis-28`}
                        value={block.title}
                        onChange={(e) =>
                          update({ ...block, title: e.target.value })
                        }
                      />
                      <div className="ms-auto flex">
                        {(
                          [
                            [m.up, ArrowUpIcon, -1],
                            [m.down, ArrowDownIcon, 1],
                            [t('delete.action'), Trash2Icon, 0],
                          ] as const
                        ).map(([label, Icon, delta]) => (
                          <Button
                            key={delta}
                            size="icon"
                            variant="ghost"
                            aria-label={`${label} ${i + 1}`}
                            title={label}
                            disabled={!draft.blocks[i + delta]}
                            onClick={() => move(delta)}
                          >
                            <Icon />
                          </Button>
                        ))}
                      </div>
                    </div>
                    {block.type === 'text' ? (
                      <textarea
                        rows={3}
                        aria-label={`${text} ${i + 1}`}
                        className={field}
                        value={block.text}
                        onChange={(e) =>
                          update({ ...block, text: e.target.value })
                        }
                      />
                    ) : (
                      <>
                        <p className="whitespace-pre-line text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {block.scope.sourceType} · {block.scope.capturedAt}
                          <br />
                          {block.scope.selection}
                          <br />
                          {block.scope.actualRows} × {block.scope.actualColumns}{' '}
                          · {m.available}:{' '}
                          {block.scope.availableRows ?? c.unknown} ×{' '}
                          {block.scope.availableColumns ?? c.unknown}
                          {block.scope.sampled && ` · ${c.sample}`}
                          {block.scope.truncated && ` · ${c.resultTruncated}`}
                        </p>
                        {block.type === 'chart' ? (
                          <img
                            className="max-h-60 max-w-full object-contain"
                            alt={block.alt}
                            src={block.image.dataUri}
                          />
                        ) : (
                          <div className="max-h-48 overflow-auto">
                            <table className="text-xs whitespace-pre">
                              <thead>
                                <tr>
                                  {block.columns.map((col) => (
                                    <th
                                      className="px-2 text-start"
                                      key={col.key}
                                    >
                                      {col.label}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {block.rows.map((row, r) => (
                                  <tr key={r}>
                                    {row.map((cell, j) => (
                                      <td className="border-t p-2" key={j}>
                                        {cell ?? '∅ NULL'}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </>
                    )}
                  </section>
                );
              })}
              <div className="flex flex-wrap justify-between gap-2">
                <Button
                  variant="outline"
                  disabled={draft.blocks.length >= 30}
                  onClick={() =>
                    change(
                      {
                        ...draft,
                        blocks: [
                          ...draft.blocks,
                          {
                            id: randomUUID(),
                            type: 'text',
                            title: text,
                            text: '',
                          },
                        ],
                      },
                      true,
                    )
                  }
                >
                  + {text}
                </Button>
                {saved.document && (
                  <Button
                    variant="ghost"
                    className="text-destructive"
                    disabled={dirty || !!busy || error === 'conflict'}
                    onClick={() => void action('delete')}
                  >
                    {m.remove}
                  </Button>
                )}
              </div>
            </fieldset>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
