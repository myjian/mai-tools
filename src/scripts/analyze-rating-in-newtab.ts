import {ChartRecord} from '../common/chart-record';
import {getChartType} from '../common/chart-type';
import {Difficulty} from '../common/difficulties';
import {
  getAchievement,
  getChartDifficulty,
  getChartLevel,
  getPlayerGrade,
  getPlayerName,
  getSongName,
} from '../common/fetch-score-util';
import {fetchScores, fetchScoresFull, SELF_SCORE_URLS} from '../common/fetch-self-score';
import {getGameRegionFromOrigin, isMaimaiNetOrigin} from '../common/game-region';
import {GameVersion} from '../common/game-version';
import {getInitialLanguage, isSupportedLanguage, Language, saveLanguage} from '../common/lang';
import {getMinConstant} from '../common/level-helper';
import {fetchGameVersion, fetchPage} from '../common/net-helpers';
import {
  getChartRecordFromPlayRecordRow,
  getIsNewRecord,
  PLAY_HISTORY_PATH,
} from '../common/play-history';
import {QueryParam} from '../common/query-params';
import {statusText} from '../common/score-fetch-progress';
import {getScriptHost} from '../common/script-host';
import {isAllowedIncomingMessage} from '../common/postmessage-security';
import {fetchSongGenre, getSongIdx, getSongNicknameWithChartType} from '../common/song-name-helper';
import {SongDatabase} from '../common/song-props';
import {fetchAllSongs, getPostMessageFunc, handleError} from '../common/util';

declare global {
  interface Window {
    ratingCalcMsgListener?: (evt: MessageEvent) => void;
  }
}

(function () {
  const BASE_URL = getScriptHost('analyze-rating-in-newtab');
  let LANG = getInitialLanguage();
  const UIString = {
    [Language.zh_TW]: {
      pleaseLogIn: '請登入 maimai NET',
      analyze: '分析 Rating',
      plateProgress: '名牌板',
    },
    [Language.en_US]: {
      pleaseLogIn: 'Please log in to maimai DX NET.',
      analyze: 'Analyze Rating',
      plateProgress: 'Plates',
    },
    [Language.ko_KR]: {
      pleaseLogIn: 'maimai DX NET에 로그인 해 주세요.',
      analyze: '레이팅 분석하기',
      plateProgress: 'Plates', // TODO
    },
  };

  const isOnFriendPage = location.pathname.includes('friend');
  const domCache = new Map<Difficulty, Document>();

  async function fetchRecentPlays(
    songDb: SongDatabase,
    visitedCharts: Set<string>,
  ): Promise<ChartRecord[]> {
    const dom = await fetchPage(PLAY_HISTORY_PATH);
    // Keep only new records
    const rows = Array.from(
      dom.querySelectorAll<HTMLElement>('.main_wrapper .p_10.t_l.f_0.v_b'),
    ).filter((row) => getIsNewRecord(row));
    return rows
      .map((row) => getChartRecordFromPlayRecordRow(row, songDb))
      .filter((r) => {
        if (r.difficulty === Difficulty.UTAGE) {
          return false;
        }
        // When multiple records of one chart exist, keep the most recent one
        const key = getSongNicknameWithChartType(r.songName, r.genre, r.chartType) + r.difficulty;
        if (visitedCharts.has(key)) {
          return false;
        }
        visitedCharts.add(key);
        return true;
      });
  }

  async function fetchRecordsFromRatingPage(
    songDb: SongDatabase,
    visitedCharts: Set<string>,
  ): Promise<ChartRecord[]> {
    const dom =
      location.pathname === '/maimai-mobile/home/ratingTargetMusic/'
        ? document
        : await fetchPage('/maimai-mobile/home/ratingTargetMusic/');
    const rows = Array.from(dom.querySelectorAll<HTMLElement>('.main_wrapper.t_c .m_15'));
    const records: ChartRecord[] = [];

    for (const row of rows) {
      const idx = getSongIdx(row);
      if (!idx) {
        // Note: we cannot use song name to determine whether to skip this row.
        // as there is a song whose name is empty.
        continue;
      }
      const songName = getSongName(row);
      const genre = songName === 'Link' ? await fetchSongGenre(idx) : '';
      const difficulty = getChartDifficulty(row);
      const chartType = getChartType(row);

      // When multiple records of one chart exist, keep the most recent one
      const key = getSongNicknameWithChartType(songName, genre, chartType) + difficulty;
      if (visitedCharts.has(key)) {
        continue;
      }
      const level = -getMinConstant(songDb.gameVer, getChartLevel(row));
      const achievement = getAchievement(row, false);
      records.push({
        songName,
        genre,
        difficulty,
        level,
        chartType,
        achievement,
        // TODO(#130): It looks like the rating page does not show FC/AP status.
        // We may need to fetch it from song details page (using idx).
        fcap: null,
      });
      visitedCharts.add(key);
    }
    return records;
  }

  /**
   * Load self scores and send them via the callback provided.
   * @return recent play records
   */
  async function fetchSelfRecords(
    gameVer: GameVersion,
    send: (action: string, payload: unknown) => void,
    fullRecords: boolean = false,
  ): Promise<ChartRecord[]> {
    // Fetch player grade
    const playerGrade = isOnFriendPage ? null : getPlayerGrade(document.body);
    if (playerGrade) {
      send('playerGrade', playerGrade);
    }
    const songDb = new SongDatabase(gameVer, null, false);
    // Fetch recent plays
    const visitedCharts = new Set<string>();
    send('showProgress', statusText(LANG, null, false));
    const recentScoreList = await fetchRecentPlays(songDb, visitedCharts);
    let scoreList = recentScoreList;
    // Fetch scores by difficulty
    for (const difficulty of SELF_SCORE_URLS.keys()) {
      send('showProgress', statusText(LANG, difficulty, false));
      const scoresByDifficulty = await (fullRecords ? fetchScoresFull : fetchScores)(
        difficulty,
        domCache,
        songDb,
      );
      scoreList = scoreList.concat(
        scoresByDifficulty.filter((r) => {
          const key = getSongNicknameWithChartType(r.songName, r.genre, r.chartType) + r.difficulty;
          const visited = visitedCharts.has(key);
          visitedCharts.add(key);
          return !visited;
        }),
      );
    }
    // Fetch records from rating page
    try {
      scoreList = scoreList.concat(await fetchRecordsFromRatingPage(songDb, visitedCharts));
    } catch (e) {
      console.warn('Failed to fetch rating page', e);
    }
    send('showProgress', '');
    send('setPlayerScore', scoreList);
    return recentScoreList;
  }

  function insertAnalyzeButton(gameVer: GameVersion, playerName: string) {
    const region = getGameRegionFromOrigin(window.location.origin);
    const urlSearch = new URLSearchParams({
      [QueryParam.GameVersion]: gameVer.toString(),
      [QueryParam.GameRegion]: region,
    });
    if (playerName) {
      urlSearch.set(QueryParam.PlayerName, playerName);
    }
    const profileBlock = document.body.querySelector('.basic_block.p_10.f_0');
    if (!profileBlock) {
      return;
    }
    let analyzeSpan = document.querySelector('.analyzeLinks') as HTMLSpanElement;
    if (analyzeSpan) {
      analyzeSpan.remove();
    }
    analyzeSpan = document.createElement('span');
    analyzeSpan.className = 'analyzeLinks f_14';

    const analyzeRatingLink = document.createElement('a');
    analyzeRatingLink.style.color = '#1477e6';
    analyzeRatingLink.target = 'selfRating';
    analyzeRatingLink.append(UIString[LANG].analyze);
    analyzeRatingLink.href = BASE_URL + '/rating-calculator/?' + urlSearch;

    const analyzePlatesLink = document.createElement('a');
    analyzePlatesLink.style.color = '#1477e6';
    analyzePlatesLink.target = 'plateProgress';
    analyzePlatesLink.append(UIString[LANG].plateProgress);
    analyzePlatesLink.href = BASE_URL + '/plate-progress/?' + urlSearch;

    analyzeSpan.append(analyzeRatingLink, ' / ', analyzePlatesLink, document.createElement('br'));

    if (location.pathname.indexOf('/maimai-mobile/playerData/') >= 0) {
      analyzeSpan.className += ' f_l';
      const playCountDiv = document.querySelector('.m_5.t_r.f_12');
      playCountDiv.insertAdjacentElement('afterbegin', analyzeSpan);
    } else {
      // If we are at /maimai-mobile/home/, comment block should exist.
      const playCommentDiv = document.querySelector('.comment_block.f_l.f_12');
      if (playCommentDiv) {
        playCommentDiv.insertAdjacentElement('afterbegin', analyzeSpan);
      } else {
        profileBlock.querySelector('.name_block').parentElement.append(analyzeSpan);
      }
    }
  }

  async function main() {
    if (!isMaimaiNetOrigin(document.location.origin)) {
      handleError(UIString[LANG].pleaseLogIn);
      return;
    }
    const gameVer = await fetchGameVersion(document.body);
    const playerName = isOnFriendPage ? null : getPlayerName(document.body);
    insertAnalyzeButton(gameVer, playerName);
    if (window.ratingCalcMsgListener) {
      window.removeEventListener('message', window.ratingCalcMsgListener);
    }
    window.ratingCalcMsgListener = async (
      evt: MessageEvent<string | {action: string; payload?: string | number}>,
    ) => {
      console.log(evt.origin, evt.data);
      if (!isAllowedIncomingMessage(evt)) {
        return;
      }
      const send = getPostMessageFunc(evt.source as WindowProxy, evt.origin);
      if (evt.data.action === 'ready') {
        send('gameVersion', gameVer);
        if (isSupportedLanguage(evt.data.payload)) {
          LANG = evt.data.payload;
        }
        const recentRecords = await fetchSelfRecords(gameVer, send);
        // domCache should be populated by fetchSelfRecords
        const allSongs = await fetchAllSongs(domCache.get(Difficulty.BASIC));
        const visitedSongs = new Set<string>();
        allSongs.forEach((s) =>
          visitedSongs.add(getSongNicknameWithChartType(s.name, s.genre, s.dx)),
        );
        for (const r of recentRecords) {
          if (
            !visitedSongs.has(getSongNicknameWithChartType(r.songName, r.genre, r.chartType))
          ) {
            allSongs.push({
              dx: r.chartType,
              name: r.songName,
              genre: r.genre,
            });
          }
        }
        send('allSongs', allSongs);
      } else if (evt.data.action === 'fetchScoresFull') {
        if (isSupportedLanguage(evt.data.payload)) {
          LANG = evt.data.payload;
        }
        fetchSelfRecords(gameVer, send, true);
      } else if (evt.data.action === 'saveLanguage') {
        if (isSupportedLanguage(evt.data.payload)) {
          LANG = evt.data.payload;
          saveLanguage(LANG);
        }
      }
    };
    window.addEventListener('message', window.ratingCalcMsgListener);
  }

  main();
})();
