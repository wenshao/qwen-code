import http from 'node:http';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Usage: npx tsx branch-mismatch.mjs [sourceRootForClientBundle] [expectBroken]
const root = process.cwd();
const srcRoot = path.resolve(process.argv[2] || root);
const expectBroken = process.argv[3] === 'expect-broken';
const preFixSession = process.env.PRE_FIX_SESSION === '1';
const preFixSessionText = preFixSession ? execFileSync('git', ['show', '1acf424d79003b02ccf73cb5ff1ebeebf07ad467:packages/web-shell/client/components/managed/managed-git-session.ts'], { cwd: root, encoding: 'utf8' }) : null;
const webDir = path.join(srcRoot, 'packages/web-shell');
const { run: runIndex } = await import(pathToFileURL(path.join(root, 'packages/serve/src/managed-git/index/index.ts')).href);
const { run: runRefs } = await import(pathToFileURL(path.join(root, 'packages/serve/src/managed-git/refs/refs.ts')).href);
const dir = fs.mkdtempSync('/tmp/d25-brmismatch-git-');
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'no-gitconfig'), LC_ALL: 'C' };
const gitAt = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const makeRepo = (name, branch, file) => {
  const p = path.join(dir, name);
  fs.mkdirSync(p, { recursive: true });
  gitAt(p, 'init', '-b', 'main');
  gitAt(p, 'config', 'user.name', 'Base');
  gitAt(p, 'config', 'user.email', 'base@example.org');
  fs.writeFileSync(path.join(p, file), `${file}\n`);
  gitAt(p, 'add', '--', file);
  gitAt(p, '-c', 'commit.gpgSign=false', 'commit', '-m', `init ${file}`);
  if (branch !== 'main') gitAt(p, 'switch', '-c', branch);
  fs.writeFileSync(path.join(p, file), `${file} modified\n`);
  return p;
};
const repoA = fs.realpathSync(makeRepo('repo-a', 'main', 'alpha.txt'));
const repoB = fs.realpathSync(makeRepo('repo-b', 'other-branch', 'beta.txt'));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const { outputFiles } = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: webDir,
    contents: `
      import React, { useEffect, useState } from 'react';import {createRoot} from 'react-dom/client';
      import {ManagedWorkspaceGitDialog} from './client/components/managed/ManagedWorkspaceGitDialog';
      import {resolveManagedGitSession} from './client/components/managed/managed-git-session';
      import {JavaManagedAgentClient} from './client/components/managed/java-managed-agent-client';
      import {I18nProvider} from './client/i18n';import {WebShellPortalRootContext} from './client/portalRoot';
      const client=new JavaManagedAgentClient({baseUrl:location.origin,getHeaders:()=>({authorization:'Bearer owner'})});
      const c={readWorkspaceGit:client.readWorkspaceGit.bind(client),previewWorkspaceGit:client.previewWorkspaceGit.bind(client),mutateWorkspaceGit:client.mutateWorkspaceGit.bind(client)};
      const ops=['preview','stage','unstage','commit','refs','createBranch'];
      const mk=(branch)=>({sessionId:'s1',updatedAt:1,workspace:{workspaceId:'ws',cwdRelative:'.',state:'ready'},worktree:{sessionId:'s1',workspaceId:'ws',cwdRelative:'.',id:'tree',revision:1,branch,baseCommit:'${'a'.repeat(40)}',state:'ready',operationId:'op',gitInspect:true,gitOperations:ops}});
      function App(){const [pair,setPair]=useState({detail:mk('main'),listed:mk('main')});useEffect(()=>{window.setBranches=(detailBranch,listedBranch)=>setPair({detail:mk(detailBranch),listed:mk(listedBranch)});},[]);const r=resolveManagedGitSession(pair.detail,pair.listed);return <WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="en"><ManagedWorkspaceGitDialog client={c} locator={{sessionId:'s1'}} worktree={r?.worktree} gitOperations={r?.worktree?.gitOperations} onClose={()=>{}}/></I18nProvider></WebShellPortalRootContext.Provider>}
      createRoot(document.querySelector('#app')).render(<App/>);
    `,
  },
  bundle: true, write: false, outdir: 'out', alias: { '@': path.join(webDir, 'client') }, jsx: 'automatic',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
  plugins: preFixSessionText ? [{
    name: 'pre-fix-session-module',
    setup(builder) {
      builder.onLoad({ filter: /managed-git-session\.ts$/ }, (args) => args.path.endsWith('client/components/managed/managed-git-session.ts') ? ({ contents: preFixSessionText, loader: 'ts', resolveDir: path.dirname(args.path) }) : undefined);
    },
  }] : undefined,
});
const css = fs.globSync(path.join(root, 'packages/web-shell/dist/**/*.css')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');

let serverRoot = repoA;
let dropNext = false;
const mutateBodies = [];
const journal = {};
let executions = 0;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, obj) => { if (!res.writableEnded) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); } };
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><link rel="stylesheet" href="/app.css"><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script>'); return; }
  if (url.pathname === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(outputFiles[0].text); return; }
  if (url.pathname === '/app.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(css); return; }
  if (url.pathname === '/control') {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw || '{}');
    if (b.serverRoot) serverRoot = b.serverRoot === 'B' ? repoB : repoA;
    if (b.dropNext) dropNext = true;
    send(200, { ok: true, executions, mutateCount: mutateBodies.length }); return;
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
        out = { operation: 'status', data: { v: 2, branch: gitAt(cwd, 'branch', '--show-current'), hasHead: true, detached: false, staged: gitAt(cwd, 'diff', '--cached', '--name-only') ? 1 : 0, unstaged: lines.length, untracked: 0, conflicted: 0 } };
      } else if (body.operation === 'diff') out = { operation: 'diff', data: { v: 1, available: true, filesCount: 1, linesAdded: 1, linesRemoved: 1, hiddenCount: 0, files: [] } };
      else out = { operation: 'log', data: { v: 1, available: true, entries: [], hasMore: false } };
    } else if (url.pathname.endsWith('/inspect')) {
      const r = body.operation === 'preview' ? await runIndex(ctx, { operation: 'preview' }) : await runRefs(ctx, { operation: 'refs' });
      out = { operation: r.operation, data: { ...r.data, target: sha(cwd) } };
    } else {
      mutateBodies.push(raw);
      const key = `${body.requestId}`;
      if (journal[key]) { send(200, journal[key]); return; }
      executions++;
      const result = body.operation === 'createBranch'
        ? await runRefs(ctx, { operation: 'createBranch', name: body.name, expectedHead: body.expectedHead, refsVersion: body.refsVersion })
        : await runIndex(ctx, { operation: body.operation, expectedHead: body.expectedHead, previewId: body.previewId, files: body.files });
      journal[key] = result;
      if (dropNext) { dropNext = false; send(503, { error: { code: 'workspace_git_unavailable', message: 'dropped reply' } }); return; }
      send(200, result);
      return;
    }
    send(200, out);
  } catch (e) { send(e.status || 500, { error: { code: 'failed', message: String(e?.message || e) } }); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const ctrl = (b) => fetch(`${origin}/control`, { method: 'POST', body: JSON.stringify(b) }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = (page, name) => page.getByRole('button', { name, exact: true });

const browser = await chromium.launch();
const results = [];
try {
  for (const order of ['detail-first', 'list-first']) {
    for (const mode of ['retry', 'confirm']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
      page.setDefaultTimeout(15000);
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      try {
        gitAt(repoA, 'reset', '--mixed', '-q');
        gitAt(repoB, 'reset', '--mixed', '-q');
        fs.writeFileSync(path.join(repoA, 'alpha.txt'), 'alpha modified fresh\n');
        fs.writeFileSync(path.join(repoB, 'beta.txt'), 'beta modified fresh\n');
        await ctrl({ serverRoot: 'A' });
        await page.goto(origin);
        await page.getByRole('button', { name: 'Stage and commit', exact: true }).waitFor();
        if (mode === 'retry') {
          await b(page, 'Stage and commit').click();
          await b(page, 'Stage alpha.txt').waitFor();
          await ctrl({ dropNext: true });
          await b(page, 'Stage alpha.txt').click();
          await b(page, 'Retry request').waitFor();
        } else {
          await b(page, 'Branches and remotes').click();
          await page.getByLabel('New branch').fill(`topic-${order}`);
          await b(page, 'Create branch').click();
          await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).waitFor();
        }
        const mutBefore = mutateBodies.length;
        // Detail (or list) switches branch to B while other side still caches A
        const dB = order === 'detail-first' ? 'other-branch' : 'main';
        const lB = order === 'detail-first' ? 'main' : 'other-branch';
        await ctrl({ serverRoot: 'B' });
        await page.evaluate(([db, lb]) => window.setBranches(db, lb), [dB, lB]);
        await sleep(450);
        // Try clicking any still-present stale Retry / Confirm buttons if present in visible DOM
        const mutDuringMismatch = mutateBodies.length - mutBefore;
        const retryVisible = await b(page, 'Retry request').isVisible().catch(() => false);
        const alertVisible = await page.getByRole('alertdialog').isVisible().catch(() => false);

        // Both sources converge on B
        await page.evaluate(() => window.setBranches('other-branch', 'other-branch'));
        await sleep(400);
        await page.getByRole('button', { name: 'Stage and commit', exact: true }).click();
        await b(page, 'Stage beta.txt').waitFor();
        await sleep(200);
        const mutAfterConverge = mutateBodies.length - mutBefore;
        // Click Stage on B now: must stage beta.txt on B with a fresh request, never replay A
        await b(page, 'Stage beta.txt').click();
        await page.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();
        await sleep(200);
        const totalMut = mutateBodies.length - mutBefore;
        assert.deepEqual(pageErrors, [], 'page errors: ' + JSON.stringify(pageErrors));
        const ok = mutDuringMismatch === 0 && !retryVisible && !alertVisible && mutAfterConverge === 0 && totalMut === 1 && !gitAt(repoB, 'branch', '--list', `topic-${order}`) && gitAt(repoB, 'diff', '--cached', '--name-only') === 'beta.txt';
        results.push({ order, mode, mutDuringMismatch, retryVisibleDuringMismatch: retryVisible, confirmVisibleDuringMismatch: alertVisible, extraMutationsOnConverge: mutAfterConverge, totalMutationsAfterUserStageOnB: totalMut, bStaged: gitAt(repoB, 'diff', '--cached', '--name-only'), ok });
        if (ok) await page.screenshot({ path: `.qwen/pr-drafts/D25/real-wtswitch/branch-mismatch-${order}-${mode}.png` });
      } catch (e) {
        results.push({ order, mode, ok: false, error: String(e.message || e).slice(0, 300) });
      } finally {
        await page.close();
        gitAt(repoB, 'reset', '--mixed', '-q');
      }
    }
  }
  const allOk = results.every((r) => r.ok);
  fs.writeFileSync('.qwen/pr-drafts/D25/real-wtswitch/branch-mismatch-results.json', JSON.stringify({ srcRoot, expectBroken, allOk, results }, null, 2));
  console.log('BRANCH MISMATCH REAL RESULTS', JSON.stringify({ allOk, results }));
  if (expectBroken) process.exit(allOk ? 2 : 0);
  if (!allOk) process.exit(1);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
