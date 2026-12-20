import {isMaimaiNetOrigin} from './game-region';
import {isAllowedOrigin} from './util';

export const FALLBACK_MAI_TOOLS_BASE_URL = 'https://myjian.github.io/mai-tools';
// const fallbackMaiToolsBaseUrl = "http://localhost:8080";

/**
 * Find where the scripts are loaded from. This function is usually used
 * by scripts running on maimai NET.
 */
export function getScriptHost(scriptName: string): string {
  const scripts = Array.from(document.querySelectorAll('script'));
  while (scripts.length) {
    const script = scripts.pop();
    if (!script || !script.src) {
      continue;
    }
    if (script.src.includes(scriptName) || script.src.includes('all-in-one')) {
      try {
        const url = new URL(script.src);
        const path = url.pathname;
        if (isAllowedOrigin(url.origin) && path.includes('/scripts/')) {
          return url.origin + path.substring(0, path.lastIndexOf('/scripts'));
        }
      } catch {
        // Ignore malformed script URLs and continue searching.
      }
    }
  }
  return FALLBACK_MAI_TOOLS_BASE_URL;
}

/**
 * Find the root url of mai-tools (this website).
 * Can be used by scripts running on maimai NET or scripts on mai-tools itself.
 */
export function getMaiToolsBaseUrl(): string {
  const {origin, protocol, pathname} = window.location;
  if (
    isMaimaiNetOrigin(origin) ||
    (protocol !== 'https:' && protocol !== 'http:') ||
    !origin ||
    origin === 'null'
  ) {
    return FALLBACK_MAI_TOOLS_BASE_URL;
  }
  if (pathname.startsWith('/mai-tools')) {
    return origin + '/mai-tools';
  }
  return origin;
}
