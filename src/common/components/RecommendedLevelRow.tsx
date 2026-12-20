import {getMaimaiSongsLink} from '../arcade-songs';
import {GameRegion} from '../game-region';
import {GameVersion} from '../game-version';
import {getOfficialLevel} from '../level-helper';
import {RecommendedLevel} from '../rank-functions';

interface Props {
  gameRegion?: GameRegion;
  gameVer?: GameVersion;
  rankTitle: string;
  recLv: RecommendedLevel;
  includeOldVersions?: boolean;
}

export const RecommendedLevelRow = ({
  gameRegion,
  gameVer,
  rankTitle,
  recLv,
  includeOldVersions,
}: Props) => {
  const officialLv = getOfficialLevel(gameVer, recLv.lv);
  const internalLv = recLv.lv.toFixed(1);
  const minGameVer = includeOldVersions ? 0 : gameVer;
  return (
    <tr>
      <td className="recLvCell">
        <a
          href={getMaimaiSongsLink(internalLv, true, gameRegion, minGameVer, gameVer)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {internalLv}
        </a>{' '}
        (
        <a
          href={getMaimaiSongsLink(officialLv, false, gameRegion, minGameVer, gameVer)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {officialLv}
        </a>
        )
      </td>
      <td>{rankTitle}</td>
      <td>{recLv.minAchv.toFixed(4)}%</td>
      <td>{recLv.rating}</td>
    </tr>
  );
};
