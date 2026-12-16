/** A user-agent is a client-provided hint, not a verified device identity. */
export function sessionDeviceSummary(userAgent: unknown): string {
  if (typeof userAgent !== 'string' || !userAgent.trim()) return 'Device information unavailable';
  const ua = userAgent;
  const browser = /\b(?:Edg|EdgA|EdgiOS)\//i.test(ua) ? 'Edge'
    : /\b(?:OPR|Opera|OPiOS)\//i.test(ua) ? 'Opera'
    : /\bSamsungBrowser\//i.test(ua) ? 'Samsung Internet'
    : /\b(?:FxiOS|Firefox)\//i.test(ua) ? 'Firefox'
    : /\b(?:CriOS|Chrome|Chromium)\//i.test(ua) ? 'Chrome-compatible browser'
    : /\bVersion\/[^ ]+.*\bSafari\//i.test(ua) ? 'Safari-compatible browser'
    : /\bThatCampus\b/i.test(ua) ? 'ThatCampus app' : 'Unknown app or browser';
  const device = /\biPhone\b/i.test(ua) ? 'iPhone'
    : /\biPad\b/i.test(ua) ? 'iPad'
    : /\bAndroid\b/i.test(ua) ? 'Android'
    : /\bWindows\b/i.test(ua) ? 'Windows'
    : /\bMacintosh\b/i.test(ua) ? 'Mac or iPad'
    : /\bLinux\b/i.test(ua) ? 'Linux' : null;
  return device ? `${browser} · ${device}` : browser;
}
