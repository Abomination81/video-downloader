const controlPages = [
  'dashboard.html', 'protection-popup.html', 'matched-rules.html', 'report.html',
  'picker-ui.html', 'unpicker-ui.html', 'zapper-ui.html',
];

export function isTrustedProtectionRequest(request, sender) {
  if (sender === undefined) return true; // Internal scheduled tasks.
  const { runtime } = chrome;
  if (sender.id !== runtime.id || !sender.url) return false;

  // Chrome can redirect through a dynamic resource URL but report the
  // extension's canonical URL as the sender of the resulting document.
  const page = sender.url.split(/[?#]/, 1)[0];
  if (page !== runtime.getURL('') + 'strictblock.html' && page !== runtime.getURL('strictblock.html')) {
    return request.what !== 'excludeFromStrictBlock' && controlPages.some(path => page === runtime.getURL(path));
  }
  if (sender.frameId !== 0 || !sender.tab) return false;
  if (request.what === 'getEnabledRulesetsDetails' || request.what === 'getCurrentConfig') return true;
  if (request.what !== 'excludeFromStrictBlock' || typeof request.permanent !== 'boolean') return false;

  // An exception must match the HTTP(S) destination shown on this warning.
  const destination = URL.parse(new URL(sender.url).hash.slice(1));
  return destination !== null && ['http:', 'https:'].includes(destination.protocol)
    && destination.hostname === request.hostname;
}
