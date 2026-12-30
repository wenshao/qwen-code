/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  mkdtemp,
  link,
  rm,
  readFile,
  writeFile,
  mkdir,
  stat,
} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { Storage } from '@qwen-code/qwen-code-core/config/storage.js';
import {
  renderReportHtml,
  type ReportDocumentV1,
} from '@qwen-code/web-templates';
import {
  baseOpts,
  request,
  createServeApp,
  fakeBridge,
  makeWorkspaceRuntimeForTest,
  WS_BOUND,
  WS_DIFFERENT,
} from './__tests__/server-test-fixture.js';
import { SessionNotFoundError } from './acp-session-bridge.js';
import {
  createWorkspaceRegistry,
  createWorkspaceGenerationGuard,
} from './workspace-registry.js';

const id = '22222222-2222-4222-a222-222222222222';
const url = `/session/${id}/report`;
const headers = {
  Host: `127.0.0.1:${baseOpts.port}`,
  Authorization: 'Bearer test-report',
};
const time = '2026-12-01T00:00:00Z';
const document: ReportDocumentV1 = {
  schemaVersion: 1,
  id: 'doc',
  revision: 0,
  createdAt: time,
  updatedAt: time,
  title: 'Marker <draft>',
  description: '',
  blocks: [{ id: 'a', title: 'Text', type: 'text', text: 'frozen' }],
};
const save = { expectedRevision: 0, document };
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'report-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function setup({ trusted = true, live = true, ambiguous = false } = {}) {
  const guard = createWorkspaceGenerationGuard();
  const owner = fakeBridge({
    summaryImpl: (sessionId) => {
      if (!live || sessionId !== id) throw new SessionNotFoundError(sessionId);
      return {
        sessionId,
        workspaceCwd: WS_DIFFERENT,
        createdAt: time,
        clientCount: 1,
        hasActivePrompt: false,
      };
    },
  });
  const base = path.join(root, 'secondary');
  const primary = makeWorkspaceRuntimeForTest({
    workspaceId: 'primary',
    workspaceCwd: WS_BOUND,
    primary: true,
    sessionRuntimeBaseDir: path.join(root, 'primary'),
    bridge: ambiguous ? owner : fakeBridge(),
  });
  const secondary = makeWorkspaceRuntimeForTest({
    workspaceId: 'secondary',
    workspaceCwd: WS_DIFFERENT,
    primary: false,
    sessionRuntimeBaseDir: base,
    bridge: owner,
    trusted,
    generationGuard: guard,
  });
  const write = vi.fn();
  secondary.routeFileSystemFactory.assertCanWrite = write;
  const workspaceRegistry = createWorkspaceRegistry([primary, secondary]);
  const app = createServeApp(
    { ...baseOpts, workspace: WS_BOUND, token: 'test-report' },
    undefined,
    { workspaceRegistry },
  );
  const project = new Storage(WS_DIFFERENT, base).getProjectDir();
  const file = path.join(project, 'report-drafts', `${id}.json`);
  return {
    api: request(app),
    project,
    file,
    guard,
    write,
    primary: new Storage(
      WS_BOUND,
      primary.sessionRuntimeBaseDir,
    ).getProjectDir(),
  };
}

it('serializes writers and preserves deletion revisions across recovery', async () => {
  const { api, file, primary } = setup();
  await api.get(url).set(headers).expect(200, { revision: 0, document: null });
  await expect(stat(path.dirname(file))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  const results = await Promise.all(
    [1, 2].map(() => api.put(url).set(headers).send(save)),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const saved = { revision: 1, document: { ...document, revision: 1 } };
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(saved);
  await expect(stat(path.join(primary, 'report-drafts'))).rejects.toMatchObject(
    { code: 'ENOENT' },
  );
  const cold = setup({ live: false });
  const chats = path.join(cold.project, 'chats');
  await mkdir(chats, { recursive: true });
  const transcript = path.join(chats, `${id}.jsonl`);
  const history =
    JSON.stringify({
      uuid: 'row',
      sessionId: id,
      cwd: WS_DIFFERENT,
      timestamp: time,
      type: 'user',
      message: { role: 'user', parts: [{ text: 'hello' }] },
    }) + '\n';
  await writeFile(transcript, history);
  await cold.api.get(url).set(headers).expect(200, saved);
  await cold.api
    .post(url + '/preview')
    .set(headers)
    .send({ expectedRevision: 1 })
    .expect(200);
  expect(await readFile(transcript, 'utf8')).toBe(history);
  await api.delete(url).set(headers).send({ expectedRevision: 0 }).expect(409);
  await api
    .delete(url)
    .set(headers)
    .send({ expectedRevision: 1 })
    .expect(200, { revision: 2, document: null });
  expect(await readFile(file, 'utf8')).not.toContain('Marker');
  await setup().api.put(url).set(headers).send(save).expect(409);
  await api
    .put(url)
    .set(headers)
    .send({ ...save, expectedRevision: 2 })
    .expect(200);
  await api
    .put(url)
    .set(headers)
    .send({ ...save, expectedRevision: 1 })
    .expect(409);
  await api
    .get(url)
    .set(headers)
    .expect(200, { revision: 3, document: { ...document, revision: 3 } });
});

it('previews only the saved version without writing and rejects read-only mutations', async () => {
  const { api, file, write } = setup();
  await api
    .post(url + '/preview')
    .set(headers)
    .send({ expectedRevision: 0 })
    .expect(404);
  await api.put(url).set(headers).send(save).expect(200);
  const before = await stat(file);
  write.mockImplementation(() => {
    throw new Error('read only');
  });
  await api
    .post(url + '/preview')
    .set(headers)
    .send({ ...save, expectedRevision: 1 })
    .expect(400);
  await api
    .post(url + '/preview')
    .set(headers)
    .send({ expectedRevision: 0 })
    .expect(409);
  await api
    .post(url + '/preview')
    .set(headers)
    .send({ expectedRevision: 1 })
    .expect(200, {
      revision: 1,
      html: renderReportHtml({ ...document, revision: 1 }),
    });
  await api
    .put(url)
    .set(headers)
    .send({ ...save, expectedRevision: 1 })
    .expect(403);
  await api.delete(url).set(headers).send({ expectedRevision: 1 }).expect(403);
  expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
});

it('denies invalid identities, unavailable generations, unknown and ambiguous owners', async () => {
  const { api, guard } = setup();
  await api.get(url).set('Host', headers.Host).expect(401);
  await api
    .get(url)
    .set(headers)
    .set('X-Qwen-Client-Id', 'bad client')
    .expect(400);
  await api.get('/session/invalid/report').set(headers).expect(400);
  await setup({ live: false }).api.get(url).set(headers).expect(404);
  await setup({ trusted: false }).api.get(url).set(headers).expect(403);
  const ambiguous = await setup({ ambiguous: true })
    .api.get(url)
    .set(headers)
    .expect(500);
  expect(ambiguous.body.code).toBe('ambiguous_session_owner');
  guard.close();
  await api.get(url).set(headers).expect(503);
});

it('keeps the saved revision when the runtime closes before commit', async () => {
  const { api, file, guard, write } = setup();
  await api.put(url).set(headers).send(save).expect(200);
  const previous = await readFile(file, 'utf8');
  write.mockImplementationOnce(() => guard.close());
  await api.delete(url).set(headers).send({ expectedRevision: 1 }).expect(503);
  expect(await readFile(file, 'utf8')).toBe(previous);
});

it('does not read a linked draft from another session', async () => {
  const { api, file } = setup();
  await api.put(url).set(headers).send(save).expect(200);
  await link(file, path.join(root, 'another.json'));
  const response = await api.get(url).set(headers).expect(500);
  expect(response.text).not.toContain(document.title);
});

it('fails closed on invalid inputs, capacity and corrupt storage', async () => {
  const { api, file } = setup();
  await api.put(url).set(headers).send({ document }).expect(400);
  await api
    .put(url)
    .set(headers)
    .send({ ...save, document: { ...document, html: 'extra' } })
    .expect(400);
  await api
    .put(url)
    .set(headers)
    .send({ ...save, document: { ...document, description: 'x'.repeat(4001) } })
    .expect(413);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, '{');
  await api.put(url).set(headers).send(save).expect(500);
  expect(await readFile(file, 'utf8')).toBe('{');
});
