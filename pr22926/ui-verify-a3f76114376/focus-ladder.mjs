import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const webDir = path.resolve('packages/web-shell');
const { outputFiles } = await build({
  stdin: { loader: 'tsx', resolveDir: webDir, contents: `
    import {createRoot} from 'react-dom/client';import {I18nProvider} from './client/i18n';import {WebShellPortalRootContext} from './client/portalRoot';
    import {ManagedWorkspaceGitDialog} from './client/components/managed/ManagedWorkspaceGitDialog';
    const call=async({operation})=>({operation,data:operation==='status'?{v:2,branch:'main',hasHead:true,detached:false,staged:0,unstaged:0,untracked:0,conflicted:0}:operation==='diff'?{v:1,available:true,filesCount:0,linesAdded:0,linesRemoved:0,hiddenCount:0,files:[]}:operation==='refs'?{v:1,head:'a'.repeat(40),target:'t',refsVersion:'r',branches:[{name:'main',oid:'a'.repeat(40),current:true,occupied:false}],remotes:[{name:'origin',url:'https://github.com/a/b'}]}:{v:1,head:'a'.repeat(40)}});
    createRoot(document.querySelector('#app')).render(<WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="en"><ManagedWorkspaceGitDialog onClose={()=>{}} locator={{workspaceId:'ws',cwdRelative:'.'}} gitOperations={['refs','removeRemote']} client={{readWorkspaceGit:call,previewWorkspaceGit:call,mutateWorkspaceGit:call}}/></I18nProvider></WebShellPortalRootContext.Provider>);
  ` }, bundle: true, write: false, outdir: 'out', alias: { '@': webDir + '/client' }, jsx: 'automatic', define: { 'import.meta.env': '{}' }, loader: { '.svg': 'dataurl' } });
const css = fs.globSync(webDir + '/dist/**/*.css').map(p => fs.readFileSync(p, 'utf8')).join('\n');
const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': req.url === '/app.js' ? 'text/javascript' : req.url === '/app.css' ? 'text/css' : 'text/html' }); res.end(req.url === '/app.js' ? outputFiles[0].text : req.url === '/app.css' ? css : `<!doctype html><link rel="stylesheet" href="/app.css"><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script>`); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const results = [];
try {
  for (let run = 1; run <= 8; run++) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(origin);
    await page.getByRole('button', { name: 'Branches and remotes', exact: true }).click();
    await page.getByRole('button', { name: 'Remove remote origin', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Remove remote origin', exact: true }).click();
    await page.getByRole('alertdialog').waitFor();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    const tDetach = Date.now();
    await page.waitForFunction(() => {
      const el = document.activeElement;
      return el instanceof HTMLButtonElement && el.textContent === 'Refresh';
    }, null, { timeout: 1000 });
    const settledAt = Date.now();
    const settledFocus = await page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent, slot: document.activeElement?.getAttribute('data-slot') }));
    await page.waitForTimeout(20);
    const after20 = await page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent }));
    assert.equal(settledFocus.text, 'Refresh');
    assert.equal(settledFocus.tag, 'BUTTON');
    assert.equal(after20.text, 'Refresh');
    assert.deepEqual(pageErrors, []);
    results.push({ run, msAfterDetachToRefresh: settledAt - tDetach, settledFocus, after20, pageErrors: pageErrors.length });
    if (run === 1) await page.screenshot({ path: '.qwen/pr-drafts/D25/real/f1-after-confirm-focus.png' });
    await page.close();
  }
} finally { await browser.close(); server.close(); }
fs.writeFileSync('.qwen/pr-drafts/D25/real/f1-close-results.json', JSON.stringify({ passed: true, runs: results.length, results }, null, 2));
console.log('F1 focus on Refresh settled in all 8 runs:', results.map(r => r.msAfterDetachToRefresh));
