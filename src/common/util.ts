import {getChartType} from './chart-type';
import {Difficulty} from './difficulties';
import {getSongName} from './fetch-score-util';
import {SELF_SCORE_URLS} from './fetch-self-score';
import {fetchPage} from './net-helpers';
import {fetchSongGenre, getSongIdx} from './song-name-helper';
import {BasicSongProps} from './song-props';

export const ALLOWED_ORIGINS = [
  'https://myjian.github.io',
];

declare const process: {env: {NODE_ENV?: string}};

export function isAllowedOrigin(origin: string): boolean {
  if (typeof origin !== 'string' || !origin) {
    return false;
  }
  if (ALLOWED_ORIGINS.includes(origin)) {
    return true;
  }
  try {
    if (process.env.NODE_ENV === 'development') {
      return origin === 'http://localhost:8080';
    }
  } catch {
    // Ignore when process is not defined in a browser runtime.
  }
  return false;
}

export function handleError(msg: string) {
  alert(msg);
}

async function parseSongList(dom: Document) {
  // This is simplified from scripts/build-song-db.ts
  const rows = Array.from(dom.querySelectorAll('.w_450.m_15.f_0') as NodeListOf<HTMLElement>);
  const songs: BasicSongProps[] = [];
  for (const d of rows) {
    const idx = getSongIdx(d);
    const name = getSongName(d);
    const isDx = getChartType(d);
    const genre = name === 'Link' ? await fetchSongGenre(idx) : '';
    songs.push({dx: isDx, name, genre});
  }
  return songs;
}

export async function fetchAllSongs(dom?: Document) {
  if (!dom) {
    const url = SELF_SCORE_URLS.get(Difficulty.BASIC);
    dom = await fetchPage(url);
  }
  return await parseSongList(dom);
}

export async function fetchSongDetailPage(idx: string) {
  const query = new URLSearchParams({idx}).toString();
  return fetchPage('/maimai-mobile/record/musicDetail/?' + query);
}

export function getPostMessageFunc(w: WindowProxy | null, origin: string) {
  return (action: string, payload: unknown) => {
    if (!w || typeof w.postMessage !== 'function' || !origin || origin === '*') {
      return;
    }
    const obj = {action, payload};
    w.postMessage(obj, origin);
  };
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
