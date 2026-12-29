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
const dir = fs.mkdtempSync('/tmp/d25-recheck-git-');
const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
git('init', '-b', 'main');
git('config', 'user.name', 'Base');
git('config', 'user.email', 'base@example.org');
fs.writeFileSync(path.join(dir, 'alpha.txt'), 'base\n');
git('add', 'alpha.txt');
git('commit', '-m', 'Initial');
fs.writeFileSync(path.join(dir, 'alpha.txt'), 'changed\n');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const { outputFiles } = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: webDir,
    contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {ManagedWorkspaceGitDialog} from './client/components/managed/ManagedWorkspaceGitDialog';
      import {JavaManagedAgentClient} from './client/components/managed/java-managed-agent-client';
      import {I18nProvider} from './client/i18n';import {WebShellPortalRootContext} from './client/portalRoot';
      const client=new JavaManagedAgentClient({baseUrl:location.origin,getHeaders:()=>({authorization:'Bearer owner'})});
      const c={readWorkspaceGit:client.readWorkspaceGit.bind(client),previewWorkspaceGit:client.previewWorkspaceGit.bind(client),mutateWorkspaceGit:client.mutateWorkspaceGit.bind(client)};
      createRoot(document.querySelector('#app')).render(<WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="en"><ManagedWorkspaceGitDialog client={c} locator={{workspaceId:'wsA',cwdRelative:'.'}} gitOperations={['preview','stage','unstage','commit','refs']} onClose={()=>{window.closedByUser=true}}/></I18nProvider></WebShellPortalRootContext.Provider>);
    `,
  },
  bundle: true, write: false, outdir: 'out', alias: { '@': path.join(webDir, 'client') }, jsx: 'automatic',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
});
const css = fs.globSync(path.join(webDir, 'dist/**/*.css')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
let preview403 = false;
let statusReads = 0;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><link rel="stylesheet" href="/app.css"><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script>'); return; }
  if (url.pathname === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(outputFiles[0].text); return; }
  if (url.pathname === '/app.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(css); return; }
  if (url.pathname === '/control') {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw || '{}');
    if (typeof b.preview403 === 'boolean') preview403 = b.preview403;
    send(200, { ok: true }); return;
  }
  if (!url.pathname.endsWith('/read') && !url.pathname.endsWith('/inspect') && !url.pathname.endsWith('/mutate')) { res.writeHead(404); res.end(); return; }
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw);
  const ctx = { root: fs.realpathSync(dir), signal: new AbortController().signal };
  try {
    let out;
    if (url.pathname.endsWith('/read')) {
      if (body.operation === 'status') {
        statusReads++;
        out = { operation: 'status', data: { v: 2, branch: 'main', hasHead: true, detached: false, staged: 0, unstaged: 1, untracked: 0, conflicted: 0 } };
      } else if (body.operation === 'diff') out = { operation: 'diff', data: { v: 1, available: true, filesCount: 1, linesAdded: 1, linesRemoved: 1, hiddenCount: 0, files: [] } };
      else out = { operation: 'log', data: { v: 1, available: true, entries: [], hasMore: false } };
    } else if (url.pathname.endsWith('/inspect')) {
      if (body.operation === 'preview' && preview403) { send(403, { error: { code: 'workspace_git_forbidden', message: 'Denied' } }); return; }
      const r = body.operation === 'preview' ? await runIndex(ctx, { operation: 'preview' }) : await runRefs(ctx, { operation: 'refs' });
      out = { operation: r.operation, data: { ...r.data, target: sha(dir) } };
    } else {
      const input = { operation: body.operation, expectedHead: body.expectedHead, previewId: body.previewId, files: body.files, identity: body.identity, message: body.message, commitTime: Math.floor(Date.now() / 1000) };
      if (body.operation === 'stage' || body.operation === 'unstage') { delete input.identity; delete input.message; delete input.commitTime; }
      out = await runIndex(ctx, input);
    }
    send(200, out);
  } catch (e) { send(e.status || 500, { error: { code: 'failed' } }); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const results = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Stage and commit', exact: true }).click();
  await page.getByRole('button', { name: 'Stage alpha.txt', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Stage alpha.txt', exact: true }).click();
  await page.getByRole('button', { name: 'Unstage alpha.txt', exact: true }).waitFor();
  await page.locator('section[aria-label="Commit changes"] input').first().fill('Draft Author');
  await fetch(`${origin}/control`, { method: 'POST', body: JSON.stringify({ preview403: true }) });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const recheck = page.getByRole('button', { name: 'Re-check permission: Stage and commit' });
  await recheck.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Stage and commit', exact: true }).count(), 0);
  assert(await page.getByRole('button', { name: 'Branches and remotes', exact: true }).isVisible());
  assert.equal(await page.locator('section[aria-label="Commit changes"]').count(), 1);
  assert(await page.locator('section[aria-label="Commit changes"]').evaluate((el) => !!el.closest('[hidden]')));
  await page.screenshot({ path: '.qwen/pr-drafts/D25/real/recheck-banner.png' });
  results.push({ step: '403 hides only index, keeps draft hidden-mounted and Refs tab' });

  const statusBefore = statusReads;
  await recheck.click();
  await page.waitForFunction(() => {
    const b = document.activeElement;
    return b && b.getAttribute('aria-label') === 'Re-check permission: Stage and commit' && !b.disabled;
  });
  assert.equal(statusReads, statusBefore, 'failed Re-check must not trigger status reads');
  assert.equal(await page.getByRole('button', { name: 'Stage and commit', exact: true }).count(), 0);
  results.push({ step: 'failed Re-check in real Chromium restores focus to Re-check button without status reads', statusReadsBefore: statusBefore, statusReadsAfter: statusReads });

  await fetch(`${origin}/control`, { method: 'POST', body: JSON.stringify({ preview403: false }) });
  await recheck.click();
  await page.getByRole('button', { name: 'Stage and commit', exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Stage and commit' && document.activeElement?.hasAttribute('aria-pressed'));
  await page.getByRole('button', { name: 'Stage and commit', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('section[aria-label="Commit changes"] input')?.value === 'Draft Author');
  assert.equal(await page.evaluate(() => window.closedByUser), undefined);
  assert.deepEqual(errors, []);
  results.push({ step: 'successful Re-check restores tab, moves focus to tab and preserves draft' });
  fs.writeFileSync('.qwen/pr-drafts/D25/real/recheck-results.json', JSON.stringify(results, null, 2));
  console.log('RECHECK REAL BROWSER ALL PASSED', JSON.stringify(results));
} finally {
  await browser.close();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
