import { HelperError } from './native';
import { httpUrl } from './schema';

export async function printFullPage(tabId: number, clickedUrl?: string) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || !tab.url || !httpUrl.safeParse(tab.url).success || (clickedUrl && clickedUrl !== tab.url)) {
    throw new HelperError('print_tab', 'Switch to the webpage you want to print and try again.');
  }
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] }, world: 'ISOLATED', func: printDocument, args: [tab.url],
  }).catch(() => []);
  if (!frame || frame.result !== 'ready') {
    throw new HelperError('print_failed', frame?.result || 'Chrome could not print this page. Open a regular webpage and try again.');
  }
}

// Serialized by chrome.scripting. Keep the native print job on the original
// document so Chrome can paginate text, preserve links and supply the real URL.
export function printDocument(expectedUrl: string): string {
  if (location.href !== expectedUrl || document.visibilityState !== 'visible' || document.contentType !== 'text/html') {
    return 'Keep the original webpage in front and try again.';
  }
  if (document.readyState !== 'complete') return 'Wait for the page to finish loading, then print again.';
  const key = Symbol.for('abomination81.full-page-print');
  const state = globalThis as typeof globalThis & { [key]?: boolean };
  if (state[key]) return 'Close the current print preview before printing again.';
  state[key] = true;

  const attribute = 'data-ab81-print-' + crypto.getRandomValues(new Uint32Array(1))[0];
  const marks = new Map<Element, Set<string>>();
  const roots = new Set<Document | ShadowRoot>();
  const sheets = new Map<Document | ShadowRoot, CSSStyleSheet>();
  let fallback: number | undefined;
  let preview: HTMLElement | undefined;
  let restorePosition: (() => void) | undefined;
  function cleanup() {
    clearTimeout(fallback);
    preview?.remove();
    window.removeEventListener('afterprint', cleanup);
    window.removeEventListener('pagehide', cleanup);
    for (const [root, sheet] of sheets) root.adoptedStyleSheets = root.adoptedStyleSheets.filter(s => s !== sheet);
    for (const el of marks.keys()) el.removeAttribute(attribute);
    delete state[key];
    restorePosition?.();
    restorePosition = undefined;
  }
  function mark(el: Element, name: string) {
    const root = el.getRootNode();
    if (!(root instanceof Document || root instanceof ShadowRoot)) return;
    roots.add(root);
    if (!marks.has(el)) marks.set(el, new Set());
    marks.get(el)!.add(name);
  }
  function expand(start: Element) {
    let el: Element | null = start;
    while (el) {
      const style = getComputedStyle(el);
      if (style.display !== 'contents') {
        mark(el, 'flow');
        if (style.display === 'grid' || (style.display === 'flex' && style.flexDirection === 'column')) mark(el, 'stack');
        if (style.position === 'absolute' || style.position === 'fixed' || style.position === 'sticky') mark(el, 'unpin');
      }
      const root = el.getRootNode();
      el = el.assignedSlot ?? el.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
  }

  const activityRoot = () => document.querySelector('[data-testid="moneyCoreRemoteHost"]')?.shadowRoot;

  // Chrome switches dark pages to a light color scheme for print. X responds
  // by remounting the entire Money app, after beforeprint and before pagination.
  // Keep a temporary inert print tree outside that app. Copy no links, event
  // handlers, form values or remote resources. Text remains native PDF text.
  function prepareActivity(root: ShadowRoot) {
    const main = root.querySelector('main');
    if (!main?.querySelector('li') || !main.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const host = document.createElement('div');
    host.setAttribute(attribute, 'paper');
    const paper = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      :host { color: black; font: 11pt/1.35 Arial, sans-serif; text-align: start; }
      * { box-sizing: border-box; min-width: 0; margin: 0; padding: 0; }
      header { display: flex; align-items: center; justify-content: space-between; gap: 1em;
        border-bottom: 1px solid; padding: 0 0 8pt; break-after: avoid; }
      h1 { font-size: 15pt; }
      h2 { font-size: 11pt; padding: 10pt 0 3pt; break-after: avoid; }
      section, li { break-inside: avoid; }
      ul, ol { list-style: none; }
      li { border-bottom: 1px solid #ddd; padding: 7pt 0; }
      .row { display: flex; gap: 9pt; align-items: center; justify-content: space-between; }
      .fields { display: grid; flex: 1; grid-template-columns: minmax(0,1fr) auto; column-gap: 9pt; align-items: center; }
      .fields > :nth-child(even) { text-align: right; white-space: nowrap; }
      .fields > :nth-child(odd) { overflow-wrap: anywhere; }
      .fields > :nth-child(n+3) { font-size: 10pt; color: #333; }
      .line { display: flex; align-items: center; gap: 3pt; }
      canvas, svg { display: block; flex: none; }
      canvas { border-radius: 10%; filter: grayscale(1); }
    `);
    paper.adoptedStyleSheets = [sheet];

    function copy(source: Node, parent: Node) {
      if (source.nodeType === Node.TEXT_NODE) { parent.appendChild(document.createTextNode(source.textContent ?? '')); return; }
      if (!(source instanceof Element) || source.matches('input,textarea,select,script,style,template,iframe,object')) return;
      const style = getComputedStyle(source);
      if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return;
      if (source instanceof HTMLImageElement) {
        if (!source.complete || !source.naturalWidth) return;
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(source.naturalWidth, 180);
        canvas.height = Math.min(source.naturalHeight, 180);
        canvas.style.width = style.width;
        canvas.style.height = style.height;
        canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
        parent.appendChild(canvas);
        return;
      }
      if (source instanceof SVGSVGElement) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', source.getAttribute('viewBox') ?? '0 0 24 24');
        svg.style.width = style.width;
        svg.style.height = style.height;
        for (const item of source.querySelectorAll('path')) {
          const path = document.createElementNS(svg.namespaceURI, 'path');
          path.setAttribute('d', item.getAttribute('d') ?? '');
          path.setAttribute('fill-rule', getComputedStyle(item).fillRule);
          svg.append(path);
        }
        parent.appendChild(svg);
        return;
      }
      const el = document.createElement(source.matches('section,h2,h3,ul,ol,li,span,del,s,strong') ? source.localName : 'div');
      if (source.matches('li > a')) el.className = 'row';
      else if (style.display === 'grid') el.className = 'fields';
      else if (style.display === 'flex' && style.flexDirection === 'row') el.className = 'line';
      if (style.textDecorationLine !== 'none') el.style.textDecorationLine = style.textDecorationLine;
      if (Number(style.fontWeight) >= 500) el.style.fontWeight = 'bold';
      for (const child of source.childNodes) copy(child, el);
      parent.appendChild(el);
    }

    const header = document.createElement('header');
    const title = document.createElement('h1');
    title.textContent = root.querySelector('h1')?.innerText ?? document.title;
    const filter = root.querySelector<HTMLElement>('header button[aria-label="Filter transactions"]')?.innerText.trim();
    if (filter) title.append(' · ' + filter);
    header.append(title);
    const account = document.querySelector<HTMLElement>('header [data-testid="SideNav_AccountSwitcher_Button"]');
    if (account?.innerText) header.append(account.innerText.replaceAll('\n', ' '));
    paper.append(header);
    copy(main, paper);
    if (paper.querySelectorAll('li').length !== main.querySelectorAll('li').length) return false;
    const layout = new CSSStyleSheet();
    layout.replaceSync(`
      body > [${attribute}] { display: none !important; }
      @media print {
        html, body { display: block !important; width: auto !important; min-width: 0 !important;
          height: auto !important; max-height: none !important; overflow: visible !important;
          background: white !important; color-scheme: light !important; }
        body > :not([${attribute}]) { display: none !important; }
        body > [${attribute}] { display: block !important; position: static !important; }
      }
    `);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, layout];
    sheets.set(document, layout);
    preview = host;
    document.body.append(host);
    // The live app can replace the scroller while the dialog is open.
    const top = main.parentElement?.scrollTop ?? 0;
    if (top > 0) {
      restorePosition = () => {
        let attempts = 0;
        const restore = () => {
          if (location.href !== expectedUrl || state[key]) return;
          const panel = activityRoot()?.querySelector('main')?.parentElement;
          if (panel?.scrollTop) return;
          if (panel && panel.scrollHeight > panel.clientHeight && panel.querySelector('li')) {
            panel.scrollTo({ top, behavior: 'instant' });
          } else if (++attempts < 40) window.setTimeout(restore, 50);
        };
        requestAnimationFrame(restore);
      };
    }
    return true;
  }

  function expandPanels() {
    const pending: (Document | ShadowRoot)[] = [document];
    while (pending.length) {
      const root = pending.pop()!;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.shadowRoot) pending.push(node.shadowRoot);
        if (node === document.scrollingElement || node.matches('textarea, select, input, iframe, [contenteditable=true]') ||
            node.clientHeight < 48 || node.clientWidth < 96 || node.scrollHeight <= node.clientHeight + 1) continue;
        const style = getComputedStyle(node);
        if (!['auto', 'scroll'].includes(style.overflowY) || style.visibility !== 'visible' ||
            !node.checkVisibility({ checkOpacity: true })) continue;
        expand(node);
        mark(node, 'panel');
      }
    }

    for (const [el, names] of marks) el.setAttribute(attribute, [...names].join(' '));
    const selector = (name: string) => '[' + attribute + '~="' + name + '"]';
    for (const root of roots) {
      const sheet = new CSSStyleSheet({ media: 'print' });
      sheet.replaceSync(`
        ${selector('flow')} {
          height: auto !important; min-height: 0 !important; max-height: none !important;
          min-width: 0 !important; max-width: 100% !important; box-sizing: border-box !important;
          overflow: visible !important; contain: none !important; content-visibility: visible !important;
          flex: 1 1 auto !important; transform: none !important; break-inside: auto !important;
        }
        ${selector('stack')} { display: block !important; width: auto !important; }
        ${selector('unpin')} { position: relative !important; inset: auto !important; }
        ${selector('panel')} { mask-image: none !important; color-scheme: light; }
        ${selector('panel')} :is(table, pre, img) { max-width: 100% !important; }
        ${selector('panel')} :is(li, tr, [role="row"], [role="listitem"]) { break-inside: avoid !important; }
        ${selector('panel')} :is(h1,h2,h3,h4) { break-after: avoid !important; }
      `);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      sheets.set(root, sheet);
    }
  }

  try {
    if (location.hostname === 'x.com' && location.pathname === '/i/money/transactions') {
      const money = activityRoot();
      if (!money || !prepareActivity(money)) {
        cleanup();
        return 'Wait for the Activity list to finish loading before printing.';
      }
    } else {
      expandPanels();
    }
    window.addEventListener('afterprint', cleanup, { once: true });
    window.addEventListener('pagehide', cleanup, { once: true });
    // Chromium can decline to show a dialog for a sandboxed document.
    fallback = window.setTimeout(cleanup, 120_000);
    window.print();
    return 'ready';
  } catch {
    cleanup();
    return 'Could not prepare this page for printing. Try Chrome’s Print command.';
  }
}
