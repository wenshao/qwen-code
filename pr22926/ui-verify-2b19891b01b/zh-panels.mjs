import { build } from 'esbuild';
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const webDir = path.resolve('packages/web-shell');
const { outputFiles } = await build({
  stdin: { loader: 'tsx', resolveDir: webDir, contents: `
    import {createRoot} from 'react-dom/client';import {I18nProvider} from './client/i18n';import {WebShellPortalRootContext} from './client/portalRoot';
    import {CommitChanges} from './client/components/managed/git/index/CommitChanges';import {BranchesRemotes} from './client/components/managed/git/refs/BranchesRemotes';
    const call=async({operation})=>({operation,data:operation==='preview'?{v:1,head:'a'.repeat(40),target:'t',previewId:'p',files:[{path:'src/app.ts',version:'v',staged:true,unstaged:true}],stagedPatch:'@@ -1 +1 @@\\n-old\\n+new',identity:{name:'Example',email:'e@example.org'}}:{v:1,head:'a'.repeat(40),target:'t',refsVersion:'r',branches:[{name:'main',oid:'a'.repeat(40),current:true,occupied:false}],remotes:[{name:'origin',url:'https://github.com/a/b'}]}});
    const App=()=>{const p=new URLSearchParams(location.search).get('panel');return <WebShellPortalRootContext.Provider value={document.querySelector('#portal')}><I18nProvider language="zh-CN"><div style={{background:'#fff',color:'#18181b',padding:24,maxWidth:900,margin:'20px auto',borderRadius:16,border:'1px solid #ddd'}}>{p==='refs'?<BranchesRemotes locator={{workspaceId:'w',cwdRelative:'.'}} gitOperations={['refs','createBranch','removeRemote']} call={call}/>:<CommitChanges locator={{workspaceId:'w',cwdRelative:'.'}} gitOperations={['preview','stage','commit']} call={call}/>}</div></I18nProvider></WebShellPortalRootContext.Provider>};
    createRoot(document.querySelector('#app')).render(<App/>);
  ` }, bundle: true, write: false, outdir: 'out', alias: { '@': webDir + '/client' }, jsx: 'automatic', define: { 'import.meta.env': '{}' }, loader: { '.svg': 'dataurl' } });
const css = fs.globSync(webDir + '/dist/**/*.css').map(p => fs.readFileSync(p, 'utf8')).join('\n');
const server = (await import('node:http')).createServer((req, res) => { res.writeHead(200, { 'content-type': req.url === '/app.js' ? 'text/javascript' : req.url === '/app.css' ? 'text/css' : 'text/html' }); res.end(req.url === '/app.js' ? outputFiles[0].text : req.url === '/app.css' ? css : `<!doctype html><link rel="stylesheet" href="/app.css"><div id="app" data-web-shell-root data-web-shell-shadcn></div><div id="portal" data-web-shell-portal-root data-web-shell-shadcn></div><script src="/app.js"></script>`); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
try {
  for (const [panel, expected] of [['index', '提交暂存变更'], ['refs', '创建分支']]) {
    const page = await browser.newPage({ viewport: { width: 960, height: 780 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/?panel=${panel === 'refs' ? 'refs' : ''}`);
    await page.getByRole('button', { name: expected, exact: true }).waitFor();
    const text = await page.locator('section').textContent();
    assert(text && /[一-鿿]/.test(text));
    await page.screenshot({ path: `.qwen/pr-drafts/D25/real/zh-${panel}.png` });
    await page.close();
  }
  console.log('zh-CN panels OK');
} finally { await browser.close(); server.close(); }
