import { build } from 'esbuild';
import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
const dir = path.resolve('packages/web-shell');
const { outputFiles } = await build({
  stdin: { loader: 'tsx', resolveDir: dir, contents: `
    import {createRoot} from 'react-dom/client';import {I18nProvider} from './client/i18n';import {WebShellPortalRootContext} from './client/portalRoot';
    import {BranchesRemotes} from './client/components/managed/git/refs/BranchesRemotes';
    const call=async({operation})=>({operation,data:operation==='refs'?{v:1,head:'a'.repeat(40),target:'t',refsVersion:'r',branches:[{name:'main',oid:'a'.repeat(40),current:true,occupied:false}],remotes:[{name:'origin',url:'https://github.com/a/b.git'}]}:{v:1,head:'a'.repeat(40)}});
    createRoot(document.querySelector('#app')).render(<WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="en"><BranchesRemotes locator={{workspaceId:'w',cwdRelative:'.'}} gitOperations={['refs','removeRemote']} call={call}/></I18nProvider></WebShellPortalRootContext.Provider>);
  ` }, bundle: true, write: false, outdir: 'out', alias: { '@': dir + '/client' }, jsx: 'automatic', define: { 'import.meta.env': '{}' }, loader: { '.svg': 'dataurl' } });
const css = fs.globSync(dir + '/dist/**/*.css').map(p => fs.readFileSync(p, 'utf8')).join('\n');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.setContent('<div data-web-shell-root data-web-shell-shadcn style="position:fixed;inset:0;z-index:var(--web-shell-dialog-backdrop-z-index,50);background:#fff;padding:30px"><div id="app"></div></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div>');
  await page.evaluate(() => document.documentElement.style.setProperty('--web-shell-dialog-backdrop-z-index', '1000'));
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: outputFiles[0].text });
  // Put the outer dialog frame above the panel's root using the exact host variable.
  await page.evaluate(() => {
    const rootBox = document.querySelector('[data-web-shell-root]');
    rootBox.setAttribute('data-slot', 'dialog-content');
    rootBox.setAttribute('role', 'dialog');
    const overlay = document.createElement('div');
    overlay.dataset.slot = 'dialog-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:var(--web-shell-dialog-backdrop-z-index);background:rgba(0,0,0,.15);pointer-events:none';
    document.querySelector('#portal').append(overlay);
  });
  await page.getByRole('button', { name: 'Remove remote origin', exact: true }).click();
  await page.getByRole('alertdialog').waitFor();
  await page.waitForTimeout(350);
  const z = await page.evaluate(() => {
    const q = (s) => getComputedStyle(document.querySelector(s)).zIndex;
    return { outerContent: q('[data-slot=dialog-content]'), alertOverlay: q('[data-slot=alert-dialog-overlay]'), alertContent: q('[data-slot=alert-dialog-content]') };
  });
  assert.equal(Number(z.alertOverlay), 1001); assert.equal(Number(z.alertContent), 1002);
  await page.screenshot({ path: '.qwen/pr-drafts/D25/ab/z1000-confirm.png' });
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' });
  const top = await confirm.evaluate(el => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit === el || el.contains(hit); });
  assert(top, 'Confirm obscured');
  await confirm.click();
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  console.log('Z1000 OK', JSON.stringify(z));
} finally { await browser.close(); }
