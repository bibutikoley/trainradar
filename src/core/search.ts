import type { RadarEngine, TrainRuntime } from './engine';
import type { StationTuple } from './types';

export interface TrainHit {
  train: TrainRuntime;
  score: number;
}

export interface StationHit {
  idx: number;
  station: StationTuple;
  score: number;
}

export interface SearchResults {
  trains: TrainHit[];
  stations: StationHit[];
  query: string;
}

function scoreText(haystack: string, needle: string): number {
  if (!needle) return 0;
  if (haystack === needle) return 100;
  if (haystack.startsWith(needle)) return 82;
  // Word-boundary prefix ("rajdhani" matches "Mumbai ... Rajdhani Express").
  const atWord = haystack.indexOf(` ${needle}`);
  if (atWord !== -1) return 68;
  if (haystack.includes(needle)) return 52;
  return 0;
}

/**
 * Case-insensitive search over train numbers, train names and stations.
 * Multi-word queries require every token to appear in the train's name/number.
 */
export function searchAll(
  engine: RadarEngine,
  rawQuery: string,
  trainLimit = 7,
  stationLimit = 5,
  isLive?: (trainId: string) => boolean,
  liveName?: (trainId: string) => string | undefined,
): SearchResults {
  const query = rawQuery.trim().toLowerCase().replace(/\s+/g, ' ');
  const empty: SearchResults = { trains: [], stations: [], query };
  if (!query) return empty;

  const tokens = query.split(' ').filter(Boolean);
  const trainHits: TrainHit[] = [];

  for (const train of engine.trains) {
    let score = scoreText(train.idLower, query);
    // Direct number queries rank above fuzzy name matches.
    if (score > 0 && /^\d+$/.test(query)) score += 20;

    const live = liveName?.(train.id)?.toLowerCase() ?? '';
    const haystack = `${train.nameLower} ${train.idLower}${live ? ` ${live}` : ''}`;
    const namesLower = live ? `${train.nameLower} ${live}` : train.nameLower;
    if (tokens.every((t) => haystack.includes(t))) {
      const tokenScore = tokens.reduce(
        (sum, t, i) =>
          sum + (i === 0 ? scoreText(namesLower, t) : Math.min(45, scoreText(namesLower, t) || 35)),
        0,
      );
      const combined = tokens.length === 1 ? Math.max(tokenScore, score) : tokenScore / tokens.length + score * 0.25;
      score = Math.max(score, combined);
    }

    // Prefer trains that are running right now when relevance is otherwise similar.
    if (score > 0 && isLive?.(train.id)) score += 20;

    if (score > 0) trainHits.push({ train, score });
  }

  trainHits.sort((a, b) => b.score - a.score || a.train.name.length - b.train.name.length || a.train.id.localeCompare(b.train.id));

  const stationHits: StationHit[] = [];
  for (let idx = 0; idx < engine.stations.length; idx++) {
    const station = engine.stations[idx];
    const code = station[0].toLowerCase();
    const name = station[1].toLowerCase();
    const codeScore = scoreText(code, query);
    const nameScore = scoreText(name, query);
    let score = Math.max(codeScore > 0 ? codeScore + 12 : 0, nameScore);
    if (tokens.length > 1 && tokens.every((t) => name.includes(t) || code.includes(t))) {
      score = Math.max(score, 58);
    }
    if (score > 0) stationHits.push({ idx, station, score });
  }

  stationHits.sort((a, b) => b.score - a.score || a.station[1].length - b.station[1].length);

  return {
    trains: trainHits.slice(0, trainLimit),
    stations: stationHits.slice(0, stationLimit),
    query,
  };
}
