import {ChartRecord, FullChartRecord} from '../common/chart-record';
import {
  fetchFriendScores,
  fetchFriendScoresFull,
  FRIEND_SCORE_URLS,
} from '../common/fetch-friend-score';
import {getPlayerGrade, getPlayerName} from '../common/fetch-score-util';
import {getGameRegionFromOrigin, isMaimaiNetOrigin} from '../common/game-region';
import {GameVersion} from '../common/game-version';
import {getInitialLanguage, isSupportedLanguage, Language, saveLanguage} from '../common/lang';
import {fetchGameVersion} from '../common/net-helpers';
import {QueryParam} from '../common/query-params';
import {statusText} from '../common/score-fetch-progress';
import {getScriptHost} from '../common/script-host';
import {isAllowedIncomingMessage} from '../common/postmessage-security';
import {SongDatabase} from '../common/song-props';
import {fetchAllSongs, getPostMessageFunc, handleError} from '../common/util';

declare global {
  interface Window {
    ratingCalcMsgListener?: (evt: MessageEvent) => void;
  }
}

const enum FriendPage {
  FRIEND_LIST,
  FRIEND_DETAIL,
  FRIEND_VS,
}

type FriendInfo = {
  name: string;
  idx: string;
  grade: string;
  page: FriendPage;
};

(function (d) {
  const BASE_URL = getScriptHost('analyze-friend-rating-in-new-tab');
  let LANG = getInitialLanguage();
  const UIString = {
    [Language.zh_TW]: {
      pleaseLogIn: '請登入 maimai NET',
      analyze: '分析 Rating',
      plateProgress: '名牌板',
      pleaseFavoriteFriend: '無法讀取分數。請先將好友加入最愛',
    },
    [Language.en_US]: {
      pleaseLogIn: 'Please log in to maimai DX NET.',
      analyze: 'Analyze Rating',
      plateProgress: 'Plates',
      pleaseFavoriteFriend: 'Failed to load scores. Please add friend to favorite.',
    },
    [Language.ko_KR]: {
      pleaseLogIn: 'maimai DX NET에 로그인 해 주세요.',
      analyze: '레이팅 분석하기',
      plateProgress: 'Plates', // TODO: translation
      pleaseFavoriteFriend: 'Failed to load scores. Please add friend to favorite.', // TODO: translation
    },
  };
  const friends_cache = new Map<string, FriendInfo>();

  function getFriendIdx(n: HTMLElement) {
    return (n.querySelector('[name=idx]') as HTMLInputElement).value;
  }

  function insertAnalyzeButton(gameVer: GameVersion, friend: FriendInfo, container: HTMLElement) {
    const region = getGameRegionFromOrigin(window.location.origin);
    const queryParams = new URLSearchParams({
      [QueryParam.GameRegion]: region,
      [QueryParam.GameVersion]: gameVer.toString(),
      [QueryParam.FriendIdx]: friend.idx,
      [QueryParam.PlayerName]: friend.name,
    });
    let analyzeSpan = (friend.page === FriendPage.FRIEND_VS ? document : container).querySelector(
      '.analyzeSpan'
    ) as HTMLSpanElement;
    if (analyzeSpan) {
      analyzeSpan.remove();
    }
    analyzeSpan = document.createElement('span');
    analyzeSpan.className = 'analyzeSpan';

    const analyzeRatingLink = d.createElement('a');
    analyzeRatingLink.className = 'f_14';
    analyzeRatingLink.style.color = '#1477e6';
    analyzeRatingLink.target = 'friendRating';
    analyzeRatingLink.innerText = UIString[LANG].analyze;
    analyzeRatingLink.href = BASE_URL + '/rating-calculator/?' + queryParams;

    const analyzePlatesLink = document.createElement('a');
    analyzePlatesLink.className = 'f_14';
    analyzePlatesLink.style.color = '#1477e6';
    analyzePlatesLink.target = 'plateProgress';
    analyzePlatesLink.append(UIString[LANG].plateProgress);
    analyzePlatesLink.href = BASE_URL + '/plate-progress/?' + queryParams;

    analyzeSpan.append(analyzeRatingLink, ' / ', analyzePlatesLink);

    if (friend.page === FriendPage.FRIEND_VS) {
      analyzeSpan.className += ' d_ib friend_comment_block f_r';
      analyzeSpan.style.transform = 'translate(-25px, -20px)';
      container.parentElement.insertAdjacentElement('afterend', analyzeSpan);
    } else {
      analyzeSpan.className += ' d_b';
      container
        .querySelector(
          friend.page === FriendPage.FRIEND_LIST ? '.friend_comment_block' : '.comment_block'
        )
        .insertAdjacentElement('afterbegin', analyzeSpan);
    }
  }

  async function fetchFriendRecords(
    gameVer: GameVersion,
    friend: FriendInfo,
    full: boolean,
    send: (action: string, payload: unknown) => void
  ) {
    // Send player grade
    if (friend.grade) {
      send('playerGrade', friend.grade);
    }
    // Fetch all scores
    try {
      let scoreList: (FullChartRecord | ChartRecord)[] = [];
      for (const difficulty of FRIEND_SCORE_URLS.keys()) {
        send('showProgress', statusText(LANG, difficulty, false));
        scoreList = scoreList.concat(
          await (full ? fetchFriendScoresFull : fetchFriendScores)(
            friend.idx,
            difficulty,
            new SongDatabase(gameVer, null, false)
          )
        );
      }
      send('showProgress', '');
      send('setPlayerScore', scoreList);
    } catch (err) {
      console.warn(err);
      handleError(UIString[LANG].pleaseFavoriteFriend);
    }
  }

  async function main() {
    if (!isMaimaiNetOrigin(document.location.origin)) {
      handleError(UIString[LANG].pleaseLogIn);
      return;
    }
    const gameVer = await fetchGameVersion(document.body);
    if (
      location.pathname.includes('/friendLevelVs/') ||
      location.pathname.includes('/friendGenreVs/')
    ) {
      const elem = document.querySelector('.friend_vs_friend_block') as HTMLElement;
      const idx = new URLSearchParams(location.search).get('idx');
      const info = {idx, name: getPlayerName(elem), grade: '', page: FriendPage.FRIEND_VS};
      if (idx) {
        friends_cache.set(idx, info);
      }
      insertAnalyzeButton(gameVer, info, elem);
    } else if (location.pathname.includes('/friend/friendDetail/')) {
      const elem = document.querySelector('.see_through_block') as HTMLElement;
      const idx = new URLSearchParams(location.search).get('idx');
      const info = {
        idx,
        name: getPlayerName(elem),
        grade: getPlayerGrade(elem),
        page: FriendPage.FRIEND_DETAIL,
      };
      if (idx) {
        friends_cache.set(idx, info);
      }
      insertAnalyzeButton(gameVer, info, elem);
    } else {
      const list = Array.from(
        d.querySelectorAll('img.friend_favorite_icon') as NodeListOf<HTMLImageElement>
      ).map((n) => n.parentElement);
      list.forEach((elem) => {
        const idx = getFriendIdx(elem);
        const info = {
          idx,
          name: getPlayerName(elem),
          grade: getPlayerGrade(elem),
          page: FriendPage.FRIEND_LIST,
        };
        if (idx) {
          friends_cache.set(idx, info);
        }
        insertAnalyzeButton(gameVer, info, elem);
      });
    }
    if (window.ratingCalcMsgListener) {
      window.removeEventListener('message', window.ratingCalcMsgListener);
    }
    window.ratingCalcMsgListener = (
      evt: MessageEvent<{action: string; payload?: string | number}>
    ) => {
      console.log(evt.origin, evt.data);
      if (!isAllowedIncomingMessage(evt)) {
        return;
      }
      const send = getPostMessageFunc(evt.source as WindowProxy, evt.origin);
      if (evt.data.action === 'getFriendRecords') {
        send('gameVersion', gameVer);
        const friend =
          typeof evt.data.payload === 'string' ? friends_cache.get(evt.data.payload) : undefined;
        if (friend) {
          fetchFriendRecords(gameVer, friend, false, send);
          fetchAllSongs().then((songs) => {
            send('allSongs', songs);
          });
        }
      } else if (evt.data.action === 'fetchFriendScoresFull') {
        const friend =
          typeof evt.data.payload === 'string' ? friends_cache.get(evt.data.payload) : undefined;
        if (friend) {
          fetchFriendRecords(gameVer, friend, true, send);
        }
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
})(document);
