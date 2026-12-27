import {isMaimaiNetOrigin} from './game-region';

export const FALLBACK_MAI_TOOLS_BASE_URL = 'https://myjian.github.io/mai-tools';
// const fallbackMaiToolsBaseUrl = "http://localhost:8080";

const TRUSTED_SCRIPT_ORIGINS = ['https://myjian.github.io'];

declare const process: {env: {NODE_ENV?: string}};

export function isAllowedScriptOrigin(origin: string): boolean {
  if (typeof origin !== 'string' || !origin) {
    return false;
  }
  if (TRUSTED_SCRIPT_ORIGINS.includes(origin)) {
    return true;
  }
  try {
    // Webpack substitutes process.env.NODE_ENV during compilation
    // so this code works in browsers
    if (process.env.NODE_ENV === 'development') {
      return origin === 'http://localhost:8080';
    }
  } catch {
    // Ignore when process is not defined. (this should not happen when code is compiled with webpack)
  }
  return false;
}

/**
 * Finds the origin and base path of the current mai-tools script.
 * Can be used by scripts running on maimai NET.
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
        if (isAllowedScriptOrigin(url.origin) && path.includes('/scripts/')) {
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
 * Returns the base URL of mai-tools.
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
