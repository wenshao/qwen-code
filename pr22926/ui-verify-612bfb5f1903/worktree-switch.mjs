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
const dir = fs.mkdtempSync('/tmp/d25-wtswitch-git-');
const evidenceDir = path.join(root, '.qwen/pr-drafts/D25/real-wtswitch');
fs.mkdirSync(evidenceDir, { recursive: true });
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'no-gitconfig'), LC_ALL: 'C' };
const gitAt = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const makeRepo = (name, branch, file, content) => {
  const p = path.join(dir, name);
  fs.mkdirSync(p, { recursive: true });
  gitAt(p, 'init', '-b', 'main');
  gitAt(p, 'config', 'user.name', 'Base');
  gitAt(p, 'config', 'user.email', 'base@example.org');
  gitAt(p, '-c', 'commit.gpgSign=false', 'commit', '--allow-empty', '-m', 'root');
  fs.writeFileSync(path.join(p, file), content);
  gitAt(p, 'add', '--', file);
  gitAt(p, '-c', 'commit.gpgSign=false', 'commit', '-m', `init ${file}`);
  if (branch !== 'main') gitAt(p, 'switch', '-c', branch);
  fs.writeFileSync(path.join(p, file), content + 'modified\n');
  return p;
};
const repoA = makeRepo('wt-a', 'main', 'alpha.txt', 'alpha\n');
const repoB = makeRepo('wt-b', 'feature-b', 'beta.txt', 'beta\n');
const realA = fs.realpathSync(repoA);
const realB = fs.realpathSync(repoB);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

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
      const wtA={sessionId:'s1',workspaceId:'wsA',cwdRelative:'.',id:'tree-A',revision:1,branch:'main',baseCommit:'${'a'.repeat(40)}',state:'ready',operationId:'opA',gitInspect:true};
      const wtB={sessionId:'s1',workspaceId:'wsA',cwdRelative:'.',id:'tree-B',revision:2,branch:'feature-b',baseCommit:'${'b'.repeat(40)}',state:'ready',operationId:'opB',gitInspect:true};
      function App(){const [w,setW]=useState(wtA);useEffect(()=>{window.setWtB=()=>setW(wtB);window.setWtA=()=>setW(wtA);},[]);return <WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="en"><ManagedWorkspaceGitDialog client={c} locator={{sessionId:'s1'}} worktree={w} gitOperations={['preview','stage','unstage','commit','refs','createBranch']} onClose={()=>{}}/></I18nProvider></WebShellPortalRootContext.Provider>}
      createRoot(document.querySelector('#app')).render(<App/>);
    `,
  },
  bundle: true, write: false, outdir: 'out', alias: { '@': path.join(webDir, 'client') }, jsx: 'automatic',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
});
const css = fs.globSync(path.join(webDir, 'dist/**/*.css')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');

let serverRoot = realA;
let mode = 'normal';
let held = null;
let clientAbortedMutate = 0;
const mutateRawBodies = [];
let executions = 0;
const journal = {};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, obj) => { if (!res.writableEnded) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); } };
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><link rel="stylesheet" href="/app.css"><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script>'); return; }
  if (url.pathname === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(outputFiles[0].text); return; }
  if (url.pathname === '/app.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(css); return; }
  if (url.pathname === '/state' && req.method === 'GET') { send(200, { hasHeld: !!held, clientAbortedMutate, executions, mutateCount: mutateRawBodies.length }); return; }
  if (url.pathname === '/control') {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw || '{}');
    if (b.serverRoot) serverRoot = b.serverRoot;
    if (b.mode) mode = b.mode;
    if (b.releaseHeld && held) { const h = held; held = null; h.res.writeHead(200, { 'content-type': 'application/json' }); h.res.end(JSON.stringify(h.result)); }
    send(200, { ok: true }); return;
  }
  if (!url.pathname.endsWith('/read') && !url.pathname.endsWith('/inspect') && !url.pathname.endsWith('/mutate')) { res.writeHead(404); res.end(); return; }
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw);
  const cwd = serverRoot;
  const ctx = { root: cwd, signal: new AbortController().signal };
  try {
    let out;
    if (url.pathname.endsWith('/read')) {
      if (body.operation === 'status') {
        const lines = execFileSync('git', ['status', '--porcelain=v1'], { cwd, env, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
        out = { operation: 'status', data: { v: 2, branch: gitAt(cwd, 'branch', '--show-current'), hasHead: true, detached: false, staged: gitAt(cwd, 'diff', '--cached', '--name-only') ? gitAt(cwd, 'diff', '--cached', '--name-only').split('\n').length : 0, unstaged: lines.length, untracked: 0, conflicted: 0 } };
      } else if (body.operation === 'diff') out = { operation: 'diff', data: { v: 1, available: true, filesCount: 1, linesAdded: 1, linesRemoved: 1, hiddenCount: 0, files: [] } };
      else out = { operation: 'log', data: { v: 1, available: true, entries: [], hasMore: false } };
    } else if (url.pathname.endsWith('/inspect')) {
      const r = body.operation === 'preview' ? await runIndex(ctx, { operation: 'preview' }) : await runRefs(ctx, { operation: 'refs' });
      out = { operation: r.operation, data: { ...r.data, target: sha(cwd) } };
    } else {
      mutateRawBodies.push(raw);
      res.on('close', () => { if (!res.writableEnded) clientAbortedMutate += 1; });
      const key = `${body.requestId}`;
      if (journal[key]) { send(200, journal[key]); return; }
      executions++;
      let result;
      if (body.operation === 'stage' || body.operation === 'unstage') {
        result = await runIndex(ctx, { operation: body.operation, expectedHead: body.expectedHead, previewId: body.previewId, files: body.files });
      } else {
        send(400, { error: { code: 'unsupported_in_rig' } }); return;
      }
      journal[key] = result;
      if (mode === 'hold-response') { held = { res, result }; return; }
      if (mode === 'drop-after-exec') { mode = 'normal'; send(503, { error: { code: 'workspace_git_unavailable', message: 'Lost reply' } }); return; }
      send(200, result);
      return;
    }
    send(200, out);
  } catch (e) { send(e.status || 500, { error: { code: 'failed', message: String(e?.message || e) } }); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const ctrl = (b) => fetch(`${origin}/control`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());
const state = () => fetch(`${origin}/state`).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const results = [];
try {
  // Scenario 1: confirmed worktree A -> B with in-flight held write and draft on A
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Stage and commit', exact: true }).click();
  await page.getByRole('button', { name: 'Stage alpha.txt', exact: true }).click();
  await page.getByLabel('Commit message').waitFor();
  await page.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();
  await page.getByLabel('Commit message').fill('draft only for worktree A');

  await ctrl({ mode: 'hold-response' });
  await page.getByRole('button', { name: 'Unstage alpha.txt', exact: true }).click();
  for (let i = 0; i < 100 && !(await state()).hasHeld; i++) await sleep(30);
  assert((await state()).hasHeld, 'A write did not reach server held state');

  await ctrl({ serverRoot: realB });
  await page.evaluate(() => window.setWtB());
  await page.getByRole('button', { name: 'Stage and commit', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Stage and commit', exact: true }).click();
  await page.getByRole('button', { name: 'Stage beta.txt', exact: true }).waitFor();
  await page.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();
  for (let i = 0; i < 50 && (await state()).clientAbortedMutate < 1; i++) await sleep(50);
  const st1 = await state();
  assert(st1.clientAbortedMutate >= 1, `in-flight A write fetch must be aborted on confirmed switch to B: ${JSON.stringify(st1)}`);
  assert.equal(await page.getByLabel('Commit message').count(), 0, 'A staged draft form must be unmounted on B (B has unstaged only)');
  assert.deepEqual(await page.locator('textarea').evaluateAll((ts) => ts.map((t) => t.value)), [], 'no draft textarea survives onto B');
  assert.equal(await page.getByRole('button', { name: 'Retry request', exact: true }).count(), 0, 'no Retry request on B');
  await page.screenshot({ path: path.join(evidenceDir, '01-switch-to-b-cleared.png') });
  await ctrl({ releaseHeld: true });
  await sleep(400);
  assert.deepEqual(await page.locator('textarea').evaluateAll((ts) => ts.map((t) => t.value)), [], 'late A reply must not resurrect A draft');
  assert.equal(await page.getByText('alpha.txt', { exact: true }).count(), 0, 'alpha.txt must not appear in B panel');
  assert.equal(gitAt(repoB, 'diff', '--cached', '--name-only'), '', 'B repo index must stay clean');
  assert.equal(gitAt(repoB, 'diff', '--cached', '--name-only'), '', 'B repo index must not be touched by A write');
  assert.deepEqual(errors, []);
  results.push({ scenario: 'confirmed worktree switch A->B aborts in-flight A write, clears draft, renders fresh B files, late A reply ignored', clientAbortedMutate: st1.clientAbortedMutate });
  await page.close();

  // Scenario 2: A retry handle + open Create branch confirmation discarded on confirmed switch to B
  const page2 = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page2.setDefaultTimeout(15000);
  const errors2 = [];
  page2.on('pageerror', (e) => errors2.push(e.message));
  await ctrl({ serverRoot: realA, mode: 'normal' });
  await page2.goto(origin);
  await page2.getByRole('button', { name: 'Stage and commit', exact: true }).click();
  await page2.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();
  const opLabel = gitAt(repoA, 'diff', '--cached', '--name-only') ? 'Unstage alpha.txt' : 'Stage alpha.txt';
  await page2.getByRole('button', { name: opLabel, exact: true }).waitFor();
  await ctrl({ mode: 'drop-after-exec' });
  await page2.getByRole('button', { name: opLabel, exact: true }).click();
  await page2.getByRole('button', { name: 'Retry request', exact: true }).waitFor();

  await page2.getByRole('button', { name: 'Branches and remotes', exact: true }).click();
  await page2.locator('section[aria-label="Branches and remotes"][aria-busy="false"]').waitFor();
  await page2.getByLabel('New branch').fill('from-worktree-a');
  await page2.getByRole('button', { name: 'Create branch', exact: true }).click();
  await page2.getByRole('alertdialog').waitFor();
  await page2.waitForTimeout(350);
  await page2.screenshot({ path: path.join(evidenceDir, '02-before-switch-open-confirm.png') });

  const beforeSwitchMutates = (await state()).mutateCount;
  await ctrl({ serverRoot: realB });
  await page2.evaluate(() => window.setWtB());
  await page2.getByRole('alertdialog').waitFor({ state: 'detached' });
  await page2.getByRole('button', { name: 'Stage and commit', exact: true }).click();
  await page2.getByRole('button', { name: 'Stage beta.txt', exact: true }).waitFor();
  await page2.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();
  assert.equal(await page2.getByRole('button', { name: 'Retry request', exact: true }).count(), 0, 'A Retry request must not survive onto B');
  await sleep(300);
  assert.equal((await state()).mutateCount, beforeSwitchMutates, 'no mutation may be sent during/after switch without user action');
  assert.equal(gitAt(repoB, 'branch', '--list', 'from-worktree-a'), '', 'branch from A confirmation must never be created on B');
  await page2.screenshot({ path: path.join(evidenceDir, '03-after-switch-no-retry-no-confirm.png') });
  assert.deepEqual(errors2, []);
  results.push({ scenario: 'confirmed worktree switch A->B discards A Retry request and closes open Create-branch confirmation without writing to B' });
  console.log('WORKTREE SWITCH REAL BROWSER PASSED', JSON.stringify(results));
  fs.writeFileSync(path.join(evidenceDir, 'worktree-switch-results.json'), JSON.stringify({ results, state: await state() }, null, 2));
  await page2.close();
} finally {
  await browser.close();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
