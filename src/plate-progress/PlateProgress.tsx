import {useEffect, useState} from 'react';

import {FullChartRecord} from '../common/chart-record';
import {GameRegion} from '../common/game-region';
import {GameVersion} from '../common/game-version';
import {getRemovedSongs} from '../common/removed-songs';
import {VersionInfo} from './plate_info';
import {PlateProgressDetail} from './PlateProgressDetail';

const BASE_URL = 'https://myjian.github.io/Taiwan-independence/external/plate-info';

interface Props {
  region: GameRegion;
  latestVersion: GameVersion;
  selectedVersion: string;
  playerScores: FullChartRecord[];
}

export function PlateProgress(props: Props) {
  const {region, selectedVersion, latestVersion} = props;
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    const isValidRegion = region === GameRegion.Jp || region === GameRegion.Intl;
    const isValidVersion = /^\d+(?:-\d+)?$/.test(selectedVersion);
    if (!isValidRegion || !isValidVersion) {
      setVersionInfo(null);
      setError('Invalid region or version');
      return;
    }

    let cancelled = false;
    fetch(`${BASE_URL}/${region}${selectedVersion}.json`)
      .then(async (res) => {
        if (cancelled) {
          return;
        }
        if (res.ok) {
          const info = await res.json();
          console.log(info);
          const sanitized = sanitizeVersionInfo(info, region, latestVersion);
          if (sanitized) {
            setVersionInfo(sanitized);
            setError('');
          } else {
            setVersionInfo(null);
            setError('Invalid plate data');
          }
        } else {
          setVersionInfo(null);
          setError(res.statusText);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setVersionInfo(null);
          setError('Failed to load plate data');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [region, selectedVersion, latestVersion]);

  return (
    <div>
      <div className="error">{error}</div>
      {versionInfo && (
        <PlateProgressDetail versionInfo={versionInfo} playerScores={props.playerScores} />
      )}
    </div>
  );
}

function sanitizeSongList(songs: unknown): string[] {
  if (!Array.isArray(songs)) {
    return [];
  }
  return songs.filter((song): song is string => typeof song === 'string');
}

function sanitizeVersionInfo(
  raw: unknown,
  region: GameRegion,
  currentVersion: GameVersion,
): VersionInfo | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const info = raw as Partial<VersionInfo>;
  if (
    typeof info.version_name !== 'string' ||
    info.plate_name === null ||
    typeof info.plate_name !== 'object' ||
    Array.isArray(info.plate_name)
  ) {
    return null;
  }
  const removedSongs = new Set(getRemovedSongs(region, currentVersion));
  return {
    version_name: info.version_name,
    plate_name: info.plate_name,
    dx_songs: sanitizeSongList(info.dx_songs).filter((s) => !removedSongs.has(s)),
    std_songs: sanitizeSongList(info.std_songs).filter((s) => !removedSongs.has(s)),
    dx_remaster_songs: sanitizeSongList(info.dx_remaster_songs).filter(
      (s) => !removedSongs.has(s),
    ),
    std_remaster_songs: sanitizeSongList(info.std_remaster_songs).filter(
      (s) => !removedSongs.has(s),
    ),
  };
}
