import http from 'node:http';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = process.cwd();
const { run: runIndex } = await import(pathToFileURL(path.join(root, 'packages/serve/src/managed-git/index/index.ts')).href);
const { run: runRefs } = await import(pathToFileURL(path.join(root, 'packages/serve/src/managed-git/refs/refs.ts')).href);
const webDir = path.join(root, 'packages/web-shell');
const dir = fs.mkdtempSync('/tmp/d25-session-drop-git-');
const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
git('init', '-b', 'main');
git('config', 'user.name', 'Base');
git('config', 'user.email', 'base@example.org');
fs.writeFileSync(path.join(dir, 'alpha.txt'), 'base\n');
git('add', 'alpha.txt');
git('commit', '-m', 'Initial');
fs.writeFileSync(path.join(dir, 'alpha.txt'), 'alpha v1\n');
const realDir = fs.realpathSync(dir);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const targetToken = sha(realDir);

const { outputFiles } = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: webDir,
    contents: `
      import React, { useState, useEffect } from 'react';import {createRoot} from 'react-dom/client';
      import {ManagedWorkspaceGitDialog} from './client/components/managed/ManagedWorkspaceGitDialog';
      import {JavaManagedAgentClient} from './client/components/managed/java-managed-agent-client';
      import {I18nProvider} from './client/i18n';import {WebShellPortalRootContext} from './client/portalRoot';
      const client=new JavaManagedAgentClient({baseUrl:location.origin,getHeaders:()=>({authorization:'Bearer owner'})});
      const c={readWorkspaceGit:client.readWorkspaceGit.bind(client),previewWorkspaceGit:client.previewWorkspaceGit.bind(client),mutateWorkspaceGit:client.mutateWorkspaceGit.bind(client)};
      const wt={sessionId:'s1',workspaceId:'wsA',cwdRelative:'.',id:'tree',revision:1,branch:'main',baseCommit:'${'a'.repeat(40)}',state:'ready',operationId:'op',gitInspect:true};
      window.__wt=wt;
      function App(){const [w,setW]=useState(wt);useEffect(()=>{window.dropWt=()=>setW(undefined);window.restoreWt=()=>setW(window.__wt);},[]);return <WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="en"><ManagedWorkspaceGitDialog client={c} locator={{sessionId:'s1'}} worktree={w} gitOperations={['preview','stage','unstage','commit','refs']} onClose={()=>{window.closedByUser=true}}/></I18nProvider></WebShellPortalRootContext.Provider>}
      createRoot(document.querySelector('#app')).render(<App/>);
    `,
  },
  bundle: true, write: false, outdir: 'out', alias: { '@': path.join(webDir, 'client') }, jsx: 'automatic',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
});
const css = fs.globSync(path.join(webDir, 'dist/**/*.css')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');

let mode = 'normal';
let held = null;
let clientAbortedMutate = 0;
let executions = 0;
let replayedCount = 0;
const mutateRawBodies = [];
const journal = {};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, obj) => { if (!res.writableEnded) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); } };
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><link rel="stylesheet" href="/app.css"><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script>'); return; }
  if (url.pathname === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(outputFiles[0].text); return; }
  if (url.pathname === '/app.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(css); return; }
  if (url.pathname === '/state' && req.method === 'GET') { send(200, { hasHeld: !!held, clientAbortedMutate, executions, replayedCount }); return; }
  if (url.pathname === '/control') {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw || '{}');
    if (b.mode) mode = b.mode;
    if (b.releaseHeld && held) { const h = held; held = null; h.res.writeHead(200, { 'content-type': 'application/json' }); h.res.end(JSON.stringify(h.result)); }
    send(200, { ok: true }); return;
  }
  if (!url.pathname.endsWith('/read') && !url.pathname.endsWith('/inspect') && !url.pathname.endsWith('/mutate')) { res.writeHead(404); res.end(); return; }
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw);
  const ctx = { root: realDir, signal: new AbortController().signal };
  try {
    let out;
    if (url.pathname.endsWith('/read')) {
      if (body.operation === 'status') {
        const lines = execFileSync('git', ['status', '--porcelain=v1'], { cwd: realDir, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
        out = { operation: 'status', data: { v: 2, branch: 'main', hasHead: true, detached: false, staged: git('diff', '--cached', '--name-only') ? git('diff', '--cached', '--name-only').split('\n').length : 0, unstaged: lines.length, untracked: 0, conflicted: 0 } };
      } else if (body.operation === 'diff') out = { operation: 'diff', data: { v: 1, available: true, filesCount: 1, linesAdded: 1, linesRemoved: 1, hiddenCount: 0, files: [] } };
      else out = { operation: 'log', data: { v: 1, available: true, entries: [], hasMore: false } };
    } else if (url.pathname.endsWith('/inspect')) {
      const r = body.operation === 'preview' ? await runIndex(ctx, { operation: 'preview' }) : await runRefs(ctx, { operation: 'refs' });
      out = { operation: r.operation, data: { ...r.data, target: targetToken } };
    } else {
      mutateRawBodies.push(raw);
      res.on('close', () => { if (!res.writableEnded) clientAbortedMutate += 1; });
      const key = `${body.requestId}`;
      if (journal[key]) {
        if (journal[key].body !== raw) { send(409, { error: { code: 'workspace_git_request_conflict' } }); return; }
        replayedCount++;
        send(200, journal[key].result);
        return;
      }
      executions++;
      const op = body.operation;
      let result;
      if (op === 'stage' || op === 'unstage') {
        result = await runIndex(ctx, { operation: op, expectedHead: body.expectedHead, previewId: body.previewId, files: body.files });
      } else {
        send(400, { error: { code: 'invalid_request' } }); return;
      }
      journal[key] = { body: raw, result };
      if (mode === 'hold-response') { held = { res, result }; return; }
      if (mode === 'drop-after-exec') { mode = 'normal'; send(503, { error: { code: 'workspace_git_unavailable', message: 'Lost reply after execution' } }); return; }
      send(200, result);
      return;
    }
    send(200, out);
  } catch (e) { send(e.status || 500, { error: { code: 'failed' } }); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const ctrl = (b) => fetch(`${origin}/control`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());
const state = () => fetch(`${origin}/state`).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const results = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Stage and commit', exact: true }).click();
  await page.getByRole('button', { name: 'Stage alpha.txt', exact: true }).waitFor();

  await ctrl({ mode: 'hold-response' });
  await page.getByRole('button', { name: 'Stage alpha.txt', exact: true }).click();
  for (let i = 0; i < 100 && !(await state()).hasHeld; i++) await sleep(30);
  assert((await state()).hasHeld, 'write did not reach held state');
  await page.evaluate(() => window.dropWt());
  await sleep(400);
  await page.evaluate(() => window.restoreWt());
  assert.equal((await state()).clientAbortedMutate, 0, 'in-flight write fetch was aborted by worktree drop');
  const tabA = page.getByRole('button', { name: 'Stage and commit', exact: true });
  await tabA.waitFor();
  await tabA.click();
  await ctrl({ releaseHeld: true });
  await page.getByRole('button', { name: 'Unstage alpha.txt', exact: true }).waitFor();
  assert.equal((await state()).executions, 1);
  results.push({ scenario: 'in-flight session write survives transient worktree drop without socket abort or extra execution' });

  fs.writeFileSync(path.join(dir, 'alpha.txt'), 'alpha v2\n');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('button', { name: 'Stage alpha.txt', exact: true }).waitFor();
  await page.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();
  const bodiesBefore2 = mutateRawBodies.length;
  await ctrl({ mode: 'drop-after-exec' });
  await page.getByRole('button', { name: 'Stage alpha.txt', exact: true }).click();
  await page.getByRole('button', { name: 'Retry request', exact: true }).waitFor();
  assert.equal(mutateRawBodies.length, bodiesBefore2 + 1);
  const originalRawBody = mutateRawBodies[bodiesBefore2];

  await page.evaluate(() => window.dropWt());
  await sleep(350);
  await page.evaluate(() => window.restoreWt());
  const tabBtn = page.getByRole('button', { name: 'Stage and commit', exact: true });
  await tabBtn.waitFor();
  await tabBtn.click();
  await page.getByRole('button', { name: 'Retry request', exact: true }).waitFor();
  await page.screenshot({ path: '.qwen/pr-drafts/D25/real/13-session-retry-kept.png' });
  await page.getByRole('button', { name: 'Retry request', exact: true }).click();
  await page.getByRole('button', { name: 'Unstage alpha.txt', exact: true }).waitFor();
  const st = await state();
  assert.equal(st.replayedCount, 1, 'retry should hit journal replay once');
  assert.equal(st.executions, 2, 'second logical write must execute only once on server');
  assert.equal(mutateRawBodies[bodiesBefore2 + 1], originalRawBody, 'retry must send byte-identical raw body and original requestId');
  assert.deepEqual(errors, []);
  results.push({ scenario: 'original requestId retry survives worktree drop, byte-identical raw body, server journal replays once without re-execution' });
  fs.writeFileSync('.qwen/pr-drafts/D25/real/session-drop-results.json', JSON.stringify({ results, state: st }, null, 2));
  console.log('SESSION DROP REAL BROWSER PASSED', JSON.stringify(results));
} finally {
  await browser.close();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
