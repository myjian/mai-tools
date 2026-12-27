import {MAIMAI_NET_ORIGINS} from './game-region';
import {FALLBACK_MAI_TOOLS_BASE_URL, isAllowedScriptOrigin} from './script-host';

function sanitizeBookmarkletScriptUrl(baseUrl: string, scriptPath: string): string {
  if (
    typeof scriptPath !== 'string' ||
    !scriptPath.startsWith('/') ||
    scriptPath.startsWith('//') ||
    scriptPath.includes('..')
  ) {
    throw new Error(`Invalid bookmarklet script path: ${scriptPath}`);
  }
  let origin = '';
  let pathname = '';
  try {
    const url = new URL(baseUrl);
    if (isAllowedScriptOrigin(url.origin)) {
      origin = url.origin;
      pathname = url.pathname.replace(/\/+$/, '');
    }
  } catch {
    // Fall back to the official base URL when baseUrl is invalid or untrusted.
  }
  if (!origin) {
    const fallback = new URL(FALLBACK_MAI_TOOLS_BASE_URL);
    origin = fallback.origin;
    pathname = fallback.pathname.replace(/\/+$/, '');
  }
  return `${origin}${pathname}${scriptPath}`;
}

function toSingleQuotedJsString(value: string): string {
  return (
    "'" +
    value
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/"/g, '\\x22')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/</g, '\\x3C')
      .replace(/>/g, '\\x3E') +
    "'"
  );
}

export function buildBookmarkletHref(baseUrl: string, scriptPath: string): string {
  const scriptUrl = sanitizeBookmarkletScriptUrl(baseUrl, scriptPath);
  const allowedOriginsLiteral = `[${MAIMAI_NET_ORIGINS.map(toSingleQuotedJsString).join(',')}]`;
  return `javascript:(function(d){if(${allowedOriginsLiteral}.indexOf(d.location.origin)>=0){var s=d.createElement('script');s.src=${toSingleQuotedJsString(
    scriptUrl + '?t=',
  )}+Math.floor(Date.now()/60000);d.body.append(s);}})(document)`;
}
