import {ChartRecord} from './chart-record';
import {ChartType} from './chart-type';
import {Difficulty} from './difficulties';

const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;

export function sanitizeImageDataUrl(src: unknown): string | null {
  if (typeof src !== 'string') {
    return null;
  }
  return SAFE_IMAGE_DATA_URL_REGEX.test(src) ? src : null;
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
