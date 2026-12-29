import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
const rig = fs.mkdtempSync('/tmp/d25-real-git-');
const repoA = path.join(rig, 'repo-a');
const repoB = path.join(rig, 'repo-b');
const evidenceDir = path.join(root, '.qwen/pr-drafts/D25/real');
fs.mkdirSync(evidenceDir, { recursive: true });
const sha = (s) => createHash('sha256').update(s).digest('hex');
const env = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: path.join(rig, 'no-gitconfig'),
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'commit.gpgSign',
  GIT_CONFIG_VALUE_0: 'false',
  LC_ALL: 'C',
};
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function makeRepo(dir, branch, filename, content) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Initial Author');
  git(dir, 'config', 'user.email', 'initial@example.org');
  fs.writeFileSync(path.join(dir, filename), content);
  git(dir, 'add', '--', filename);
  git(dir, 'commit', '-m', `initial ${branch}`);
  if (branch !== 'main') git(dir, 'switch', '-c', branch);
}
makeRepo(repoA, 'main', 'alpha.txt', 'alpha base\n');
makeRepo(repoB, 'branch-b', 'beta.txt', 'beta base\n');
const repos = { wsA: { cwdRelative: '.', path: repoA }, wsB: { cwdRelative: '.', path: repoB } };
const targetFor = (workspaceId) => sha(fs.realpathSync(repos[workspaceId].path));
const defaultOps = ['preview', 'stage', 'unstage', 'commit', 'refs', 'createBranch', 'addRemote', 'setRemote', 'removeRemote'];
const grants = {
  wsA: new Set(['preview']),
  wsB: new Set(['preview']),
  viewer: new Set(['preview', 'refs']),
};
const journalFile = path.join(rig, 'journal.json');
const journal = fs.existsSync(journalFile) ? JSON.parse(fs.readFileSync(journalFile)) : {};
const requests = [];
const aborted = [];
const executions = [];
let dropNext = false;
let inspectFailureStatus = 0;
let statusFailureNext = false;
let holdNextPreview = false;
let heldPreview = null;
const actors = { 'token-owner': 'owner', 'token-viewer': 'viewer', 'token-other': 'other' };

function currentFiles(cwd) {
  const out = execFileSync('git', ['status', '--porcelain=v1', '-z', '-uall'], { cwd, env, encoding: 'utf8' });
  const rows = out.split('\0');
  const files = [];
  for (let i = 0; i < rows.length; i++) {
    const entry = rows[i];
    if (!entry) continue;
    const code = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (code.includes('R') || code.includes('C')) i++;
    const full = path.join(cwd, filePath);
    const bytes = fs.existsSync(full) ? fs.readFileSync(full) : Buffer.from('<deleted>');
    files.push({ path: filePath, version: sha(bytes), staged: code[0] !== ' ' && code[0] !== '?', unstaged: code[1] !== ' ' || code === '??' });
  }
  return files;
}
async function preview(cwd) {
  const reply = await runIndex({ root: fs.realpathSync(cwd), signal: new AbortController().signal }, { operation: 'preview' });
  return { ...reply.data, target: sha(fs.realpathSync(cwd)) };
}
async function refs(cwd) {
  const reply = await runRefs({ root: fs.realpathSync(cwd), signal: new AbortController().signal }, { operation: 'refs' });
  return { ...reply.data, target: sha(fs.realpathSync(cwd)) };
}
function readStatus(cwd) {
  const files = currentFiles(cwd);
  let branch = '';
  try { branch = git(cwd, 'branch', '--show-current'); } catch {}
  return { v: 2, branch: branch || 'detached', hasHead: true, detached: !branch, staged: files.filter(f => f.staged).length, unstaged: files.filter(f => f.unstaged).length, untracked: currentFilesRaw(cwd).filter(l => l.startsWith('??')).length, conflicted: 0 };
}
function currentFilesRaw(cwd) {
  return execFileSync('git', ['status', '--porcelain=v1', '-z', '-uall'], { cwd, env, encoding: 'utf8' }).split('\0').filter(Boolean);
}
function readLog(cwd) {
  const raw = execFileSync('git', ['log', '-n', '20', '--format=%H%x1f%h%x1f%an%x1f%at%x1f%s'], { cwd, env, encoding: 'utf8' }).trim();
  return { v: 1, available: true, entries: raw ? raw.split('\n').map((row) => { const [s, shortSha, authorName, d, subject] = row.split('\x1f'); return { sha: s, shortSha, authorName, authorDate: Number(d), subject }; }) : [], hasMore: false };
}
function readDiff(cwd) {
  const names = execFileSync('git', ['diff', '--name-only'], { cwd, env, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  const files = names.map((p) => ({ path: p, added: 0, removed: 0, isBinary: false, isUntracked: false, isDeleted: false, truncated: false }));
  return { v: 1, available: true, filesCount: files.length, linesAdded: 0, linesRemoved: 0, hiddenCount: 0, files };
}
function locatorFrom(body, actor) {
  const spec = repos[body.workspaceId];
  if (!spec || body.cwdRelative !== '.' || body.sessionId) return null;
  return { ...spec, workspaceId: body.workspaceId, actor };
}
function actorGrants(actor, workspaceId) {
  if (actor === 'owner') return grants[workspaceId];
  if (actor === 'viewer') return grants.viewer;
  return new Set();
}
function allowedSet(actor, workspaceId, operation) {
  return actorGrants(actor, workspaceId).has(operation);
}
async function mutate(actor, body, rawBody) {
  const loc = locatorFrom(body, actor);
  if (!loc) return { status: 404, obj: { error: { code: 'workspace_not_found', message: 'Workspace not found' } } };
  const key = `${actor}:${body.requestId}`;
  const existing = journal[key];
  if (existing) {
    if (existing.body !== rawBody) return { status: 409, obj: { error: { code: 'workspace_git_request_conflict', message: 'Request ID reused' } } };
    return { status: 200, obj: existing.result, replayed: true };
  }
  const op = body.operation;
  if (!allowedSet(actor, body.workspaceId, op)) {
    return { status: 403, obj: { error: { code: 'workspace_git_forbidden', message: 'Operation not granted' } } };
  }
  if (body.target !== sha(fs.realpathSync(loc.path))) {
    return { status: 409, obj: { error: { code: 'workspace_git_stale', message: 'Target changed' } } };
  }
  const ctx = { root: fs.realpathSync(loc.path), signal: new AbortController().signal };
  executions.push({ actor, operation: op, requestId: body.requestId, time: Date.now() });
  try {
    let result;
    if (op === 'stage' || op === 'unstage') {
      result = await runIndex(ctx, { operation: op, expectedHead: body.expectedHead, previewId: body.previewId, files: body.files });
    } else if (op === 'commit') {
      result = await runIndex(ctx, { operation: op, expectedHead: body.expectedHead, previewId: body.previewId, identity: body.identity, message: body.message, commitTime: Math.floor(Date.now() / 1000) });
    } else if (['createBranch', 'addRemote', 'setRemote', 'removeRemote'].includes(op)) {
      result = await runRefs(ctx, { operation: op, expectedHead: body.expectedHead, refsVersion: body.refsVersion, name: body.name, ...(body.url !== undefined ? { url: body.url } : {}) });
    } else {
      return { status: 400, obj: { error: { code: 'invalid_request', message: 'Unsupported operation' } } };
    }
    journal[key] = { body: rawBody, result };
    fs.writeFileSync(journalFile, JSON.stringify(journal, null, 2));
    return { status: 200, obj: result };
  } catch (error) {
    return { status: error.status || 409, obj: { error: { code: error.status === 400 ? 'invalid_request' : 'workspace_git_conflict', message: error.message } } };
  }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const appCode = `
import React, {useMemo, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {I18nProvider} from './client/i18n';
import {WebShellPortalRootContext} from './client/portalRoot';
import {JavaManagedAgentClient} from './client/components/managed/java-managed-agent-client';
import {useManagedGitDialog} from './client/components/managed/use-managed-git-dialog';
const client = new JavaManagedAgentClient({baseUrl: window.location.origin, credentials: 'same-origin', getHeaders: () => ({authorization: 'Bearer ' + (localStorage.getItem('rigToken') || 'token-owner')})});
const call = (name, ...args) => client[name](...args);
const gitDiscovery = {capabilities: (...a) => call('workspaceGitCapabilities', ...a), readWorkspaceGit: (...a) => call('readWorkspaceGit', ...a), previewWorkspaceGit: (...a) => call('previewWorkspaceGit', ...a), mutateWorkspaceGit: (...a) => call('mutateWorkspaceGit', ...a), inspectWorkspaceGit: (...a) => call('inspectWorkspaceGit', ...a)};
const provider = {gitDiscovery};
function App() {
  const [workspaces, setWorkspaces] = useState([]);
  const [pendingTarget, setPendingTarget] = useState(null);
  const sync = async () => { const r = await fetch('/rig/workspaces', {headers:{authorization:'Bearer token-owner'}}); setWorkspaces(await r.json()); };
  const git = useManagedGitDialog({provider, interactive: true, workspaces});
  React.useEffect(() => { sync(); window.syncGrants = sync; }, []);
  const initialSelection = React.useRef(false);
  React.useEffect(() => { if (!initialSelection.current && workspaces.length) { initialSelection.current = true; git.onGitSelection({workspaceId:'wsA',cwdRelative:'.'}); } }, [workspaces]);
  React.useEffect(() => { if (pendingTarget && git.openGit) { git.openGit(pendingTarget.target, pendingTarget.trigger); setPendingTarget(null); } }, [pendingTarget, git.openGit]);
  return React.createElement('div', null,
    React.createElement('button', {id:'open-a', disabled: !git.openGit, onClick: e => git.openGit({workspaceId:'wsA',cwdRelative:'.'}, e.currentTarget)}, 'Open A'),
    React.createElement('button', {id:'open-b', disabled: !workspaces.length, onClick: e => {const target={workspaceId:'wsB',cwdRelative:'.'}; git.onGitSelection(target); setPendingTarget({target, trigger:e.currentTarget});}}, 'Open B'),
    git.gitDialog);
}
createRoot(document.querySelector('#app')).render(React.createElement(WebShellPortalRootContext.Provider, {value: document.querySelector('#portal')}, React.createElement(I18nProvider, {language: 'en'}, React.createElement(App))));
`;

const cssFiles = fs.globSync(path.join(webDir, 'dist/**/*.css')).map(f => fs.readFileSync(f, 'utf8'));
const css = cssFiles.join('\n');
assert(css.length > 10000, 'production CSS missing');
const { outputFiles } = await build({
  stdin: { loader: 'tsx', resolveDir: webDir, contents: appCode },
  bundle: true, write: false, outdir: 'out', alias: { '@': path.join(webDir, 'client') }, jsx: 'automatic',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, loader: { '.svg': 'dataurl', '.woff2': 'dataurl' },
});
const bundle = outputFiles[0].text;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script></body></html>');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(bundle); return; }
    if (req.method === 'GET' && url.pathname === '/app.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(css); return; }
    if (url.pathname === '/rig/workspaces' && req.method === 'GET') {
      const rows = Object.entries(repos).map(([workspaceId, r]) => ({ workspaceId, defaultCwdRelative: r.cwdRelative, state: 'active', gitOperations: [...grants[workspaceId]] }));
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(rows)); return;
    }
    if (url.pathname.startsWith('/rig/control') && req.method === 'POST') {
      const body = JSON.parse(await readBody(req));
      if (body.grants) for (const [k, v] of Object.entries(body.grants)) grants[k] = new Set(v);
      if ('dropNext' in body) dropNext = body.dropNext;
      if ('inspectFailureStatus' in body) inspectFailureStatus = body.inspectFailureStatus;
      if ('statusFailureNext' in body) statusFailureNext = body.statusFailureNext;
      if ('holdNextPreview' in body) holdNextPreview = body.holdNextPreview;
      if (body.releaseHold && heldPreview) { const { res: hr, payload } = heldPreview; heldPreview = null; send(hr, 200, payload); }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true })); return;
    }
    if (!url.pathname.startsWith('/api/agent/web-shell/v1/workspaces/git/')) { res.writeHead(404); res.end(); return; }
    const raw = await readBody(req);
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const actor = actors[token];
    if (!actor) { send(res, 401, { error: { code: 'unauthorized', message: 'Bad token' } }); return; }
    const route = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
    const body = JSON.parse(raw);
    requests.push({ route, actor, raw, body, time: Date.now() });
    if (route === 'read') {
      const spec = repos[body.workspaceId];
      if (!spec || body.cwdRelative !== '.') { send(res, 404, { error: { code: 'workspace_not_found', message: 'No workspace' } }); return; }
      let data;
      if (body.operation === 'status' && statusFailureNext) { statusFailureNext = false; send(res, 503, { error: { code: 'temporarily_unavailable', message: 'Injected status failure' } }); return; }
      if (body.operation === 'capabilities') data = { v: 1, workspaceId: body.workspaceId, cwdRelative: body.cwdRelative, sessionId: body.sessionId, worktreeId: body.worktreeId, worktreeRevision: body.worktreeRevision, gitRead: true, gitInspect: false };
      else if (body.operation === 'status') data = readStatus(spec.path);
      else if (body.operation === 'log') data = readLog(spec.path);
      else if (body.operation === 'diff') data = readDiff(spec.path);
      else if (body.operation === 'diffFile') data = { v: 1, available: true, path: body.path, hunks: [] };
      if (!data) { send(res, 400, { error: { code: 'invalid_request', message: 'Bad read' } }); return; }
      send(res, 200, { operation: body.operation, data }); return;
    }
    if (route === 'inspect') {
      if (inspectFailureStatus) { const code = inspectFailureStatus; inspectFailureStatus = 0; send(res, code, { error: { code: 'stale_or_busy', message: 'Injected inspect failure' } }); return; }
      const loc = locatorFrom(body, actor);
      if (!loc || !actorGrants(actor, body.workspaceId).has('preview') && body.operation === 'preview' || body.operation === 'refs' && !actorGrants(actor, body.workspaceId).has('refs')) {
        send(res, 403, { error: { code: 'workspace_git_forbidden', message: 'Not granted' } }); return;
      }
      const data = body.operation === 'preview' ? await preview(loc.path) : body.operation === 'refs' ? await refs(loc.path) : null;
      if (!data) { send(res, 400, { error: { code: 'invalid_request', message: 'Bad inspect' } }); return; }
      const payload = { operation: body.operation, data };
      if (body.operation === 'preview' && holdNextPreview) { holdNextPreview = false; heldPreview = { res, payload }; res.on('close', () => { if (!res.writableEnded) aborted.push({ route: 'inspect', body, closedAt: Date.now() }); }); return; }
      send(res, 200, payload); return;
    }
    if (route === 'mutate') {
      const result = await mutate(actor, body, raw);
      console.log('MUTATE', body.operation, body.requestId, 'replayed=' + !!result.replayed, 'status=' + result.status, 'time=' + Date.now());
      if (dropNext) { dropNext = false; send(res, 503, { error: { code: 'workspace_git_unavailable', message: 'Reply lost after execution' } }); return; }
      send(res, result.status, result.obj, body.requestId && result.status >= 400 ? { 'x-request-id': body.requestId } : {}); return;
    }
    send(res, 404, {});
  } catch (error) { console.error('RIG ERROR', error); if (!res.headersSent) send(res, 500, { error: { code: 'rig_error', message: String(error.message || error) } }); }
});
function readBody(req) { return new Promise((resolve, reject) => { let s = ''; req.setEncoding('utf8'); req.on('data', c => s += c); req.on('end', () => resolve(s)); req.on('error', reject); }); }
function send(res, status, obj, extra = {}) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); }
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const control = (body) => fetch(`${origin}/rig/control`, { method: 'POST', body: JSON.stringify(body) });
const checks = [];
function pass(label) { checks.push(label); console.log('PASS', label); }
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const pageErrors = [];
  page.on('pageerror', e => { pageErrors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  await page.goto(origin);
  await page.locator('#open-a:enabled').waitFor();
  const b = (name) => page.getByRole('button', { name, exact: true });
  const openA = async () => { await b('History').waitFor({ state: 'detached' }).catch(() => {}); await page.locator('#open-a').click(); await b('Diff').waitFor(); };

  await page.locator('#open-a').focus();
  await page.keyboard.press('Enter');
  await b('History').waitFor();
  assert.equal(await b('Stage and commit').count(), 0);
  assert.equal(await b('Branches and remotes').count(), 0);
  pass('real discovery + capabilities with preview-only grant exposes no write/ref controls');
  const idleCommit = () => page.locator('section[aria-label="Commit changes"][aria-busy="false"]').waitFor();

  fs.writeFileSync(path.join(repoA, 'alpha.txt'), 'alpha staged\n');
  fs.writeFileSync(path.join(repoA, 'beta new.txt'), 'new file content\n');
  await control({ grants: { wsA: ['preview', 'stage', 'unstage', 'commit'] } });
  await page.evaluate(() => window.syncGrants());
  await b('Stage and commit').click();
  await b('Stage alpha.txt').waitFor();
  await b('Stage alpha.txt').click();
  await idleCommit();
  assert(git(repoA, 'diff', '--cached', '--name-only').includes('alpha.txt'));
  pass('real stage persisted into git index');

  fs.writeFileSync(path.join(repoA, 'alpha.txt'), 'alpha retry\n');
  await b('Refresh').click();
  await idleCommit();
  await control({ dropNext: true });
  await b('Stage alpha.txt').evaluate(el => el.click());
  await sleep(800);
  await b('Retry request').waitFor();
  await page.screenshot({ path: path.join(evidenceDir, 'retry-error.png') });
  await control({ inspectFailureStatus: 409 });
  await b('Refresh').click();
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(x => x.textContent === 'Retry request'));
  pass('manual Refresh receiving 409 preserves uncertain write retry');
  await b('Retry request').click();
  await idleCommit();
  await b('Commit staged changes').waitFor();
  const stageCalls = requests.filter(r => r.route === 'mutate' && r.body.operation === 'stage').slice(-2);
  assert.equal(stageCalls.length, 2);
  assert.equal(stageCalls[0].raw, stageCalls[1].raw);
  assert.equal(executions.filter(e => e.operation === 'stage' && e.requestId === JSON.parse(stageCalls[0].raw).requestId).length, 1);
  pass('dropped reply retried identical raw request and original requestId; journal replay executed once');

  await page.getByLabel('Author and committer name').fill('Real Browser');
  await page.getByLabel('Email for this commit').fill('real@example.org');
  await page.getByLabel('Commit message').fill('Real persisted commit');
  await control({ statusFailureNext: true });
  await b('Refresh').click();
  await page.getByRole('button', { name: 'History', exact: true }).waitFor();
  await b('Stage and commit').waitFor();
  await b('Refresh').click();
  await page.getByText('Current Git branch: main').waitFor();
  pass('transient status failure keeps tabs and write panel mounted until Refresh recovers');
  await page.getByRole('checkbox', { name: 'I confirm all staged changes and this one-time identity.' }).check();
  const beforeCommits = Number(git(repoA, 'rev-list', '--count', 'HEAD'));
  await control({ dropNext: true });
  await b('Commit staged changes').click();
  await b('Retry request').waitFor();
  await b('Retry request').click();
  await idleCommit();
  assert.equal(Number(git(repoA, 'rev-list', '--count', 'HEAD')), beforeCommits + 1);
  assert.equal(git(repoA, 'log', '-1', '--format=%s'), 'Real persisted commit');
  const commitCalls = requests.filter(r => r.route === 'mutate' && r.body.operation === 'commit');
  assert.equal(commitCalls.length, 2);
  assert.equal(commitCalls[0].raw, commitCalls[1].raw);
  pass('commit with dropped reply persisted once and reloaded from real git');

  await control({ grants: { wsA: defaultOps } });
  await page.evaluate(() => window.syncGrants());
  await b('Branches and remotes').click();
  const refsIdle = async () => { await page.locator('section[aria-label="Branches and remotes"][aria-busy="false"]').waitFor(); };
  await refsIdle();
  await b('Create branch').waitFor();
  await page.getByLabel('New branch').fill('d25-topic');
  await b('Create branch').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  await refsIdle();
  assert(git(repoA, 'branch', '--list', 'd25-topic').includes('d25-topic'));
  pass('branch create persisted to real refs');

  await page.getByLabel('Remote name').fill('origin');
  await page.getByLabel('GitHub URL').fill('https://github.com/example/d25.git');
  await b('Add remote').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  await refsIdle();
  assert.equal(git(repoA, 'remote', 'get-url', 'origin'), 'https://github.com/example/d25.git');
  await b('Remove remote origin').click();
  await page.getByRole('alertdialog').waitFor();
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(evidenceDir, 'confirm-remote.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.textContent === 'Remove remote');
  assert(git(repoA, 'remote').includes('origin'));
  await b('Remove remote origin').click();
  await page.getByRole('alertdialog').waitFor();
  await control({ grants: { wsA: defaultOps.filter(op => op !== 'removeRemote') } });
  await page.evaluate(() => window.syncGrants());
  await page.getByRole('alertdialog').waitFor();
  assert(await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).isDisabled());
  assert(await page.getByRole('alertdialog').evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.textContent === 'Refresh');
  pass('open confirmation survives grant removal with Confirm disabled and closes focus to Refresh');
  await control({ grants: { wsA: defaultOps } });
  await page.evaluate(() => window.syncGrants());
  await b('Remove remote origin').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click();
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  await refsIdle();
  assert(!git(repoA, 'remote').split('\n').includes('origin'));
  pass('nested confirmation Escape preserves focus and cancel; confirmed removal persists');

  await page.getByLabel('Refresh').count();
  await b('History').click();
  await page.getByText('Real persisted commit').waitFor();
  assert.equal(await b('History').getAttribute('aria-pressed'), 'true');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(evidenceDir, 'persisted-history.png') });
  await page.reload();
  await page.locator('#open-a:enabled').waitFor();
  await page.locator('#open-a').click();
  await b('History').click();
  await page.getByText('Real persisted commit').waitFor();
  pass('browser reload and new dialog still read persisted commit from real git');

  await b('Stage and commit').click();
  await b('Stage beta new.txt').click();
  await idleCommit();
  await page.getByLabel('Author and committer name').focus();
  const writeCallsBeforeRevoke = executions.length;
  await control({ grants: { wsA: ['preview'] } });
  await page.evaluate(() => window.syncGrants());
  await b('Stage and commit').waitFor({ state: 'detached' });
  await b('Branches and remotes').waitFor({ state: 'detached' });
  await b('Changes').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Changes');
  const tokenHeaders = { 'content-type': 'application/json', authorization: 'Bearer token-viewer' };
  const pDirect = await fetch(`${origin}/api/agent/web-shell/v1/workspaces/git/inspect`, { method: 'POST', headers: tokenHeaders, body: JSON.stringify({ operation: 'preview', workspaceId: 'wsA', cwdRelative: '.' }) }).then(r => r.json());
  const denied = await fetch(`${origin}/api/agent/web-shell/v1/workspaces/git/mutate`, { method: 'POST', headers: tokenHeaders, body: JSON.stringify({ operation: 'stage', workspaceId: 'wsA', cwdRelative: '.', requestId: 'direct-denied', target: pDirect.data.target, expectedHead: pDirect.data.head, previewId: pDirect.data.previewId, files: pDirect.data.files.slice(0, 1) }) });
  assert.equal(denied.status, 403);
  const other = await fetch(`${origin}/api/agent/web-shell/v1/workspaces/git/mutate`, { method: 'POST', headers: { ...tokenHeaders, authorization: 'Bearer token-other' }, body: JSON.stringify({ operation: 'stage', workspaceId: 'wsA', cwdRelative: '.', requestId: 'foreign-denied', target: pDirect.data.target, expectedHead: pDirect.data.head, previewId: pDirect.data.previewId, files: pDirect.data.files.slice(0, 1) }) });
  assert.equal(other.status, 403);
  assert.equal(executions.length, writeCallsBeforeRevoke);
  pass('server-side viewer and foreign actor 403 blocks real git mutation; read remains allowed');

  fs.writeFileSync(path.join(repoA, 'alpha.txt'), 'changed after preview\n');
  const ownerHeaders = { 'content-type': 'application/json', authorization: 'Bearer token-owner' };
  const ownerPreview = await fetch(`${origin}/api/agent/web-shell/v1/workspaces/git/inspect`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ operation: 'preview', workspaceId: 'wsA', cwdRelative: '.' }) }).then(r => r.json());
  const row = ownerPreview.data.files.find(f => f.path === 'alpha.txt');
  const stageBody = { operation: 'stage', workspaceId: 'wsA', cwdRelative: '.', requestId: 'revoke-after-preview', target: ownerPreview.data.target, expectedHead: ownerPreview.data.head, previewId: ownerPreview.data.previewId, files: [{ path: row.path, version: row.version }] };
  await control({ grants: { wsA: ['preview'] } });
  const staleGrant = await fetch(`${origin}/api/agent/web-shell/v1/workspaces/git/mutate`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify(stageBody) });
  assert.equal(staleGrant.status, 403);
  await control({ grants: { wsA: defaultOps } });
  const forgedPreview = await fetch(`${origin}/api/agent/web-shell/v1/workspaces/git/mutate`, { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ ...stageBody, requestId: 'forged-preview-id', previewId: '0'.repeat(64) }) });
  assert.equal(forgedPreview.status, 409);
  assert(!git(repoA, 'diff', '--cached', '--name-only').split('\n').includes('alpha.txt') || !git(repoA, 'diff', '--name-only').split('\n').includes('alpha.txt'));
  pass('dispatch-time revocation returns 403 and forged previewId is rejected by production engine');

  fs.writeFileSync(path.join(repoB, 'beta.txt'), 'beta changed for target switch\n');
  await control({ grants: { wsA: defaultOps, wsB: defaultOps } });
  await page.evaluate(() => window.syncGrants());
  await page.locator('#open-a').evaluate(el => el.click());
  await b('Stage and commit').click();
  await page.getByText('alpha.txt', { exact: true }).waitFor();
  await idleCommit();
  await control({ holdNextPreview: true });
  await b('Refresh').click();
  for (let i = 0; i < 50 && !heldPreview; i++) await sleep(50);
  assert(heldPreview, 'preview request was not held');
  await page.locator('#open-b').evaluate(el => el.click());
  await b('Stage and commit').waitFor();
  await b('Stage and commit').click();
  await b('Stage beta.txt').waitFor();
  assert.equal(await page.getByText('alpha.txt', { exact: true }).count(), 0);
  await control({ releaseHold: true });
  await page.screenshot({ path: path.join(evidenceDir, 'switched-target.png') });
  assert(aborted.length > 0, 'switch did not abort held preview HTTP request');
  pass('target switch aborts held preview HTTP and renders beta repo without late alpha overwrite');

  assert.deepEqual(pageErrors, []);
  fs.writeFileSync(path.join(evidenceDir, 'summary.json'), JSON.stringify({ origin, repoA, repoB, checks, requests: requests.length, executions: executions.length, pageErrors }, null, 2));
  console.log(`ALL ${checks.length} REAL CHECKS PASSED`);
} finally {
  console.log('SERVER REQUESTS', requests.map(r => `${r.route}:${r.body.operation}`).join(','));
  if (heldPreview) { try { send(heldPreview.res, 200, heldPreview.payload); } catch {} }
  await browser.close();
  server.close();
}
