import http from 'node:http';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = process.cwd();
const outDir = path.join(root, '.qwen/pr-drafts/D25/ab');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const baseDir = process.argv[2];
assert(baseDir && fs.existsSync(path.join(baseDir, 'packages/web-shell/client/components/managed/ManagedWorkspaceGitDialog.tsx')), 'base worktree required');
const { run: runIndex } = await import(pathToFileURL(path.join(root, 'packages/serve/src/managed-git/index/index.ts')).href);
const { run: runRefs } = await import(pathToFileURL(path.join(root, 'packages/serve/src/managed-git/refs/refs.ts')).href);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
import crypto from 'node:crypto';
const css = fs.globSync(path.join(root, 'packages/web-shell/dist/**/*.css')).map(f => fs.readFileSync(f, 'utf8')).join('\n');

async function bundleFor(worktree) {
  const dir = path.join(worktree, 'packages/web-shell');
  const link = path.join(worktree, 'node_modules');
  if (!fs.existsSync(link)) fs.symlinkSync(path.join(root, 'node_modules'), link);
  const { outputFiles } = await build({
    stdin: { loader: 'tsx', resolveDir: dir, contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {ManagedWorkspaceGitDialog} from './client/components/managed/ManagedWorkspaceGitDialog';
      import {JavaManagedAgentClient} from './client/components/managed/java-managed-agent-client';
      import {I18nProvider} from './client/i18n';import {WebShellPortalRootContext} from './client/portalRoot';
      const client=new JavaManagedAgentClient({baseUrl:location.origin,getHeaders:()=>({authorization:'Bearer owner'})});
      const post=(route,req,signal)=>fetch('/api/agent/web-shell/v1/workspaces/git/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(req),signal}).then(async r=>{const b=await r.json();if(!r.ok)throw Object.assign(new Error('http'),{status:r.status});return b;});
      const c={readWorkspaceGit:client.readWorkspaceGit.bind(client),inspectWorkspaceGit:client.inspectWorkspaceGit?.bind(client),previewWorkspaceGit:(req,sig)=>post('inspect',req,sig),mutateWorkspaceGit:(req,sig)=>post('mutate',req,sig)};
      createRoot(document.querySelector('#app')).render(<WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="en"><ManagedWorkspaceGitDialog client={c} locator={{workspaceId:'wsA',cwdRelative:'.'}} gitOperations={['preview','stage','unstage','commit','refs','createBranch','removeRemote']} onClose={()=>{window.closedByUser=true}}/></I18nProvider></WebShellPortalRootContext.Provider>);
    ` },
    bundle: true, write: false, outdir: 'out', alias: { '@': path.join(dir, 'client') }, jsx: 'automatic',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
  });
  return outputFiles[0].text;
}

function makeRepo(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'Base'); git('config', 'user.email', 'base@example.org');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'base\n'); git('add', 'a.txt'); git('commit', '-m', 'Initial base');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  return dir;
}
const template = makeRepo(path.join(outDir, 'template'));
async function startArm(name, script) {
  let repoDir = '';
  const serverLog = { mutate: 0, inspect: 0, read: 0 };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><link rel="stylesheet" href="/app.css"><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script>`); return; }
    if (url.pathname === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(script); return; }
    if (url.pathname === '/app.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(css); return; }
    if (!url.pathname.endsWith('/read') && !url.pathname.endsWith('/inspect') && !url.pathname.endsWith('/mutate')) { res.writeHead(404); res.end(); return; }
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const cwd = fs.realpathSync(repoDir);
    const ctx = { root: cwd, signal: new AbortController().signal };
    try {
      let out;
      if (url.pathname.endsWith('/read')) {
        serverLog.read++;
        if (body.operation === 'status') {
          const lines = execFileSync('git', ['status', '--porcelain=v1'], { cwd, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
          out = { operation: 'status', data: { v: 2, branch: execFileSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8' }).trim(), hasHead: true, detached: false, staged: 0, unstaged: lines.length, untracked: 0, conflicted: 0 } };
        } else if (body.operation === 'diff') out = { operation: 'diff', data: { v: 1, available: true, filesCount: 1, linesAdded: 1, linesRemoved: 1, hiddenCount: 0, files: [{ path: 'a.txt', added: 1, removed: 1, isBinary: false, isUntracked: false, isDeleted: false, truncated: false }] } };
        else out = { operation: 'log', data: { v: 1, available: true, entries: [{ sha: 'a'.repeat(40), shortSha: 'aaaaaaa', authorDate: 1700000000, authorName: 'Base', subject: 'Initial base' }], hasMore: false } };
      } else if (url.pathname.endsWith('/inspect')) {
        serverLog.inspect++;
        const r = body.operation === 'preview' ? await runIndex(ctx, { operation: 'preview' }) : await runRefs(ctx, { operation: 'refs' });
        out = { operation: r.operation, data: { ...r.data, target: sha(cwd) } };
      } else {
        serverLog.mutate++;
        const input = { operation: body.operation, expectedHead: body.expectedHead, previewId: body.previewId, files: body.files, identity: body.identity, message: body.message, commitTime: Math.floor(Date.now() / 1000) };
        if (body.operation === 'stage' || body.operation === 'unstage') delete input.identity, delete input.message, delete input.commitTime;
        out = await runIndex(ctx, input);
      }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
    } catch (e) { console.error('AB SERVER ERROR', e); res.writeHead(e.status || 500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'failed' } })); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, setRepo: (d) => { repoDir = d; }, serverLog, close: () => new Promise(r => server.close(r)) };
}

const browser = await chromium.launch();
const results = [];
try {
  for (const arm of ['base', 'head']) {
    const script = await bundleFor(arm === 'base' ? baseDir : root);
    const srv = await startArm(arm, script);
    try {
      for (const [tag, width, height, colorScheme] of [['1280-light', 1280, 720, 'light'], ['390-dark', 390, 844, 'dark']]) {
        const dir = path.join(outDir, `${arm}-${tag}-repo`);
        makeRepo(dir);
        fs.writeFileSync(path.join(dir, 'a.txt'), 'changed ' + tag + '\n');
        srv.setRepo(dir);
        const page = await browser.newPage({ viewport: { width, height }, colorScheme });
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on('pageerror', e => { errors.push(e.message); console.log('AB PAGEERROR', arm, tag, e.message); });
        await page.goto(srv.origin);
        await page.waitForTimeout(500);
        const buttons = () => page.locator('[role=dialog] button').evaluateAll(bs => bs.map(b => b.textContent));
        const beforeButtons = await buttons();
        const hasIndexTab = beforeButtons.includes('Stage and commit');
        const hasRefsTab = beforeButtons.includes('Branches and remotes');
        if (arm === 'base') { assert(!hasIndexTab && !hasRefsTab); }
        else {
          assert(hasIndexTab && hasRefsTab);
          await page.getByRole('button', { name: 'Stage and commit', exact: true }).click();
          await page.getByRole('button', { name: 'Stage a.txt', exact: true }).waitFor();
          if (tag === '390-dark') {
            await page.getByRole('button', { name: 'Branches and remotes', exact: true }).click();
            await page.getByText('main', { exact: false }).first().waitFor();
          } else {
            await page.getByRole('button', { name: 'Stage a.txt', exact: true }).click();
            await page.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();
          }
        }
        await page.waitForTimeout(350);
        const metrics = await page.locator('[role=dialog]').evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
        assert(metrics.scrollWidth <= metrics.clientWidth + 1, `${arm} ${tag} horizontal overflow ${JSON.stringify(metrics)}`);
        assert.deepEqual(errors, []);
        const screenshot = `${arm}-${tag}.png`;
        await page.screenshot({ path: path.join(outDir, screenshot) });
        results.push({ arm, viewport: `${width}x${height}`, colorScheme, hasIndexTab, hasRefsTab, initialButtons: beforeButtons, finalButtons: await buttons(), metrics, errors, screenshot, serverLog: { ...srv.serverLog } });
        await page.close();
      }
    } finally { await srv.close(); }
  }
} finally { await browser.close(); }
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.map(r => ({ arm: r.arm, viewport: r.viewport, hasIndexTab: r.hasIndexTab, hasRefsTab: r.hasRefsTab, metrics: r.metrics, errors: r.errors.length }))));
