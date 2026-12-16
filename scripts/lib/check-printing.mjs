import assert from 'node:assert/strict';
import { join } from 'node:path';
import { clickActionPopup } from './click-action-popup.mjs';

// All requests are fulfilled in the disposable browser. Exercise the actual
// extension worker and substitute page.pdf() for the interactive print dialog.
export async function checkPrinting({context, worker, cdp, id, output, rpc}) {
  const page = await context.newPage();
  const activity = 'https://x.com/i/money/transactions';
  await page.route('**/*', request => request.fulfill({
    contentType:'text/html', body: `<!doctype html><title>Print fixture</title>
      <style>body{margin:0;display:flex} body:has([data-testid="moneyCoreRemoteHost"]){background:black;color:white}
      header{width:230px}header aside{position:fixed;height:100vh;width:220px;overflow:auto}
      .outer{width:1050px;display:flex;flex-direction:column;height:100vh;overflow:hidden}
      .inner{position:relative;flex:1;overflow:auto}</style>
      <header><aside><nav>Navigation</nav><div><button data-testid="SideNav_AccountSwitcher_Button">Sample account</button></div></aside></header>
      <div class="outer"><div class="inner" data-testid="moneyCoreRemoteHost"></div></div>`
  }));
  for (const [kind,url] of [['panel','https://print.example.test/'],['activity',activity]]) {
    await page.goto(url);
    await page.evaluate(kind => {
      const app = document.querySelector('.inner');
      if (kind !== 'activity') app.removeAttribute('data-testid');
      const root = kind === 'activity' ? app.attachShadow({mode:'open'}) : app;
      root.innerHTML = `<style>
          .wrap{height:100vh;display:flex;flex-direction:column;overflow:hidden}
          .rows{flex:1 1 0%;position:relative;overflow-y:auto;mask-image:linear-gradient(black,black)}
          main{margin:auto;max-width:700px;display:flex;flex-direction:column}
          section{padding:8px}h2{margin:0;font-size:15px}ul{margin:0;padding:0;list-style:none}
          li{height:68px}li a{display:flex;justify-content:space-between;padding:16px;min-height:36px}
          .extra{height:68px}
        </style><div class="wrap"><h1>Activity</h1><div class="rows"><main>
        ${Array.from({length:25},(_,i)=>`<section><h2>Item ${i+1}</h2><ul><li><a><div>Record-${100+i}</div><div>Value-${200+i}</div></a></li></ul></section>`).join('')}
        </main></div><div class="extra"><input placeholder="Search"></div></div>`;
      root.querySelector('.rows').scrollTop = 502;
      if (kind === 'activity') {
        // Reproduce X remounting the list when Chrome changes color scheme.
        const content = root.querySelector('main');
        content.querySelector('li:last-child a div:last-child').style.textDecoration = 'line-through';
        const replacement = app.cloneNode(false);
        const next = replacement.attachShadow({mode:'open'});
        window.addEventListener('beforeprint', () => app.replaceWith(replacement), {once:true});
        window.addEventListener('afterprint', () => {
          next.append(...root.childNodes);
          next.querySelector('.rows').scrollTop = 0;
        }, {once:true});
      }
    },kind);
    const tabId = await worker.evaluate(async url => (await chrome.tabs.query({active:true})).find(t=>t.url===url).id,url);
    const inspect = () => page.evaluate(() => {
      const app = document.querySelector('.inner'), root = app.shadowRoot ?? app;
      const panel = root.querySelector('.rows');
      return {height:panel.clientHeight,scrollHeight:panel.scrollHeight,top:panel.scrollTop,
        last:root.querySelector('section:last-child').getBoundingClientRect().bottom,
        sheets:document.adoptedStyleSheets.length + (app.shadowRoot?.adoptedStyleSheets.length ?? 0),
        marks:[document.body,...document.body.children].some(e=>e.getAttributeNames().some(n=>n.startsWith('data-ab81-print-')))};
    });
    const previous = await inspect();
    assert.ok(previous.height < previous.scrollHeight && previous.top > 0);
    await worker.evaluate(tabId=>chrome.scripting.executeScript({target:{tabId},func:()=>{
      window.print = () => document.documentElement.setAttribute('data-preview','open');
    }}),tabId);
    if (kind==='activity') {
      const targets = await cdp.send('Target.getTargets', {filter:[{type:'tab'},{exclude:true}]});
      await cdp.send('Extensions.triggerAction',{id,targetId:targets.targetInfos.find(t=>t.url===url).targetId});
      await clickActionPopup(cdp, 'chrome-extension://'+id+'/popup.html','#print-page:enabled');
    } else {
      await worker.evaluate(async tabId=>{
        const tab=await chrome.tabs.get(tabId);
        for (const fn of menuHandlers) fn({menuItemId:'print-page',pageUrl:tab.url},tab);
      },tabId);
    }
    await page.waitForSelector('html[data-preview]',{state:'attached',timeout:5000});
    const screen = await inspect();
    assert.equal(screen.height,previous.height);
    assert.equal(screen.top,previous.top);
    assert.ok(screen.marks && screen.sheets);
    const duplicate=await rpc({type:'print-page',tabId});
    assert.equal(duplicate.ok,false);
    await page.emulateMedia({media:'print'});
    if (kind === 'panel') {
      const print = await inspect();
      assert.equal(print.height,print.scrollHeight);
      assert.ok(print.last>2000);
      assert.equal(await page.locator('li a').evaluateAll(links=>links.filter(el=>el.clientWidth>=300 &&
        el.getBoundingClientRect().right<=innerWidth).length),25);
    } else {
      const snapshot = await worker.evaluate(async tabId => (await chrome.scripting.executeScript({
        target:{tabId},func:()=>{
          const host = [...document.body.children].find(el=>el.getAttributeNames().some(n=>n.startsWith('data-ab81-print-')));
          const paper = chrome.dom.openOrClosedShadowRoot(host);
          return {count:paper.querySelectorAll('li').length, printable:host.clientHeight>1000,
            style:getComputedStyle(paper.querySelector('li div div:last-child')).textDecorationLine,
            controls:paper.querySelectorAll('input,script,a,iframe').length,
            account:paper.textContent.includes('Sample account')};
        }
      }))[0].result,tabId);
      assert.deepEqual(snapshot,{count:25,printable:true,style:'line-through',controls:0,account:true});
    }
    const pdf=await page.pdf({path:join(output,'full-print-'+kind+'.pdf'),format:'Letter',displayHeaderFooter:true,margin:{top:'0.5in',bottom:'0.5in',left:'0.4in',right:'0.4in'}});
    assert.ok((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length>=2);
    await page.emulateMedia({media:'screen'});
    await page.waitForFunction(top=>{
      const app=document.querySelector('.inner');
      return (app.shadowRoot ?? app).querySelector('.rows').scrollTop===top;
    },previous.top,{timeout:4000});
    assert.deepEqual(await inspect(),previous);
    console.log('PASS full-page printing: '+kind+', multiple sheets, isolated styles and restored scroll');
  }
  await page.close();
}
