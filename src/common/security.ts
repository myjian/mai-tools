import {ChartRecord, FullChartRecord} from './chart-record';
import {ChartType} from './chart-type';
import {Difficulty} from './difficulties';
import {isMaimaiNetOrigin, MAIMAI_NET_ORIGINS} from './game-region';
import {FALLBACK_MAI_TOOLS_BASE_URL} from './script-host';
import {BasicSongProps} from './song-props';
import {isAllowedOrigin} from './util';

export interface WindowMessagePayload {
  action: string;
  payload?: unknown;
  [key: string]: unknown;
}

const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const SAFE_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function getTrustedMaimaiNetOrigin(referrer: string | null | undefined): string | null {
  if (!referrer) {
    return null;
  }
  try {
    const origin = new URL(referrer).origin;
    return isMaimaiNetOrigin(origin) ? origin : null;
  } catch {
    return null;
  }
}

export function isValidMessageObject(data: unknown): data is WindowMessagePayload {
  return (
    data !== null &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    typeof (data as {action?: unknown}).action === 'string'
  );
}

export function isMessageFromMaimaiOpener(
  evt: MessageEvent,
  opener: Window | null = window.opener,
): evt is MessageEvent<WindowMessagePayload> {
  return (
    Boolean(opener) &&
    evt.source === opener &&
    isMaimaiNetOrigin(evt.origin) &&
    isValidMessageObject(evt.data)
  );
}

export function postMessageToMaimaiOpener(
  opener: Window | null,
  trustedOrigin: string | null,
  data: {action: string; payload?: unknown},
): void {
  if (!opener || typeof opener.postMessage !== 'function') {
    return;
  }
  if (trustedOrigin && isMaimaiNetOrigin(trustedOrigin)) {
    opener.postMessage(data, trustedOrigin);
    return;
  }
  for (const origin of MAIMAI_NET_ORIGINS) {
    opener.postMessage(data, origin);
  }
}

export function isAllowedIncomingMessage(
  evt: MessageEvent,
  currentWindow: Window = window,
): evt is MessageEvent<WindowMessagePayload> {
  return (
    isAllowedOrigin(evt.origin) &&
    evt.source != null &&
    evt.source !== currentWindow &&
    typeof (evt.source as WindowProxy).postMessage === 'function' &&
    isValidMessageObject(evt.data)
  );
}

export function sanitizeImageDataUrl(src: unknown): string | null {
  if (typeof src !== 'string') {
    return null;
  }
  return SAFE_IMAGE_DATA_URL_REGEX.test(src) ? src : null;
}

export function createSafeImageObjectUrl(value: unknown): string | null {
  if (!(value instanceof Blob)) {
    return null;
  }
  const mime = value.type.toLowerCase().split(';')[0].trim();
  if (mime !== '' && !SAFE_IMAGE_MIME_TYPES.has(mime)) {
    return null;
  }
  const safeBlob = mime === '' ? new Blob([value], {type: 'image/png'}) : value;
  return URL.createObjectURL(safeBlob);
}

export function sanitizeCssImageUrl(src: unknown): string | null {
  if (typeof src !== 'string' || src.length === 0 || /[\r\n\0]/.test(src)) {
    return null;
  }
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:') {
      return null;
    }
    return url.href.replace(
      /["'()\\]/g,
      (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase(),
    );
  } catch {
    return null;
  }
}

export function sanitizeBookmarkletScriptUrl(baseUrl: string, scriptPath: string): string {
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
    if (isAllowedOrigin(url.origin)) {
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

export function buildBookmarkletHref(scriptUrl: string): string {
  const allowedOriginsLiteral = `[${MAIMAI_NET_ORIGINS.map(toSingleQuotedJsString).join(',')}]`;
  return `javascript:(function(d){if(${allowedOriginsLiteral}.indexOf(d.location.origin)>=0){var s=d.createElement('script');s.src=${toSingleQuotedJsString(
    scriptUrl + '?t=',
  )}+Math.floor(Date.now()/60000);d.body.append(s);}})(document)`;
}

function parseValidChartRecord(item: unknown): ChartRecord | null {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) {
    return null;
  }
  const candidate = item as Record<string, unknown>;
  if (
    typeof candidate.songName !== 'string' ||
    typeof candidate.achievement !== 'number' ||
    !Number.isFinite(candidate.achievement) ||
    candidate.achievement < 0 ||
    candidate.achievement > 101 ||
    typeof candidate.difficulty !== 'number' ||
    !Number.isInteger(candidate.difficulty) ||
    candidate.difficulty < Difficulty.BASIC ||
    candidate.difficulty > Difficulty.UTAGE ||
    typeof candidate.chartType !== 'number' ||
    !Number.isInteger(candidate.chartType) ||
    candidate.chartType < ChartType.STANDARD ||
    candidate.chartType > ChartType.UTAGE
  ) {
    return null;
  }
  return {
    songName: candidate.songName,
    genre: typeof candidate.genre === 'string' ? candidate.genre : '',
    difficulty: candidate.difficulty as Difficulty,
    level:
      typeof candidate.level === 'number' && Number.isFinite(candidate.level)
        ? candidate.level
        : 0,
    chartType: candidate.chartType as ChartType,
    achievement: candidate.achievement,
    fcap: typeof candidate.fcap === 'string' ? candidate.fcap : null,
  };
}

export function sanitizeChartRecords(raw: unknown): ChartRecord[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const records: ChartRecord[] = [];
  for (const item of raw) {
    const record = parseValidChartRecord(item);
    if (record) {
      records.push(record);
    }
  }
  return records;
}

export function sanitizeFullChartRecords(raw: unknown): FullChartRecord[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const records: FullChartRecord[] = [];
  for (const item of raw) {
    const baseRecord = parseValidChartRecord(item);
    if (!baseRecord) {
      continue;
    }
    const candidate = item as Record<string, unknown>;
    const rawDxScore = candidate.dxscore;
    let dxscore: FullChartRecord['dxscore'] = null;
    if (rawDxScore !== null && typeof rawDxScore === 'object' && !Array.isArray(rawDxScore)) {
      const ds = rawDxScore as Record<string, unknown>;
      if (
        typeof ds.max === 'number' &&
        Number.isFinite(ds.max) &&
        typeof ds.player === 'number' &&
        Number.isFinite(ds.player) &&
        typeof ds.ratio === 'number' &&
        Number.isFinite(ds.ratio) &&
        typeof ds.star === 'number' &&
        Number.isFinite(ds.star)
      ) {
        dxscore = {
          max: ds.max,
          player: ds.player,
          ratio: ds.ratio,
          star: ds.star,
        };
      }
    }
    records.push({
      ...baseRecord,
      version:
        typeof candidate.version === 'number' && Number.isInteger(candidate.version)
          ? candidate.version
          : -1,
      sync: typeof candidate.sync === 'string' ? candidate.sync : null,
      dxscore,
    });
  }
  return records;
}

export function sanitizeBasicSongProps(raw: unknown): BasicSongProps[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const songs: BasicSongProps[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.name !== 'string' ||
      typeof candidate.dx !== 'number' ||
      !Number.isInteger(candidate.dx) ||
      candidate.dx < ChartType.STANDARD ||
      candidate.dx > ChartType.UTAGE
    ) {
      continue;
    }
    songs.push({
      name: candidate.name,
      dx: candidate.dx as ChartType,
      genre: typeof candidate.genre === 'string' ? candidate.genre : '',
      ico: typeof candidate.ico === 'string' ? candidate.ico : undefined,
    });
  }
  return songs;
}

export function sanitizeFilename(name: string): string {
  if (typeof name !== 'string') {
    return 'photo';
  }
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
    .trim()
    .replace(/\.+$/, '');
  return cleaned || 'photo';
}
