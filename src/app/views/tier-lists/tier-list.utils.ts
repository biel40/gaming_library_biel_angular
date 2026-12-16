import { Videogame } from '../../services/supabase/supabase.service';
import {
  AnnualTierList,
  PickerFilterMode,
  TIER_DEFINITIONS,
  TIER_ORDER,
  TierDefinition,
  TierDistributionItem,
  TierId,
  TierListStats,
  TierRow
} from './tier-list.models';

export function getTierDefinition(tierId: TierId): TierDefinition {
  return TIER_DEFINITIONS.find(def => def.id === tierId) ?? TIER_DEFINITIONS[0];
}

export function createDefaultTierRows(): TierRow[] {
  return TIER_DEFINITIONS.map(def => ({
    id: def.id,
    label: def.defaultLabel,
    gameIds: []
  }));
}

export function createDefaultTierList(year: number, customTitle?: string): AnnualTierList {
  const trimmedTitle = customTitle?.trim();
  return {
    year,
    title: trimmedTitle && trimmedTitle.length > 0 ? trimmedTitle : `Tier List ${year}`,
    tiers: createDefaultTierRows(),
    updatedAt: new Date().toISOString()
  };
}

export function normalizeTierRows(rawTiers: unknown): TierRow[] {
  const rawList = Array.isArray(rawTiers) ? rawTiers : [];
  const rawById = new Map<string, { label?: unknown; gameIds?: unknown }>();

  for (const entry of rawList) {
    if (entry && typeof entry === 'object' && 'id' in entry) {
      const record = entry as { id?: unknown; label?: unknown; gameIds?: unknown };
      if (typeof record.id === 'string') {
        rawById.set(record.id.toUpperCase(), record);
      }
    }
  }

  const seenGameIds = new Set<string>();

  return TIER_DEFINITIONS.map(def => {
    const existing = rawById.get(def.id);
    const label =
      typeof existing?.label === 'string' && existing.label.trim().length > 0
        ? existing.label.trim()
        : def.defaultLabel;

    const rawIds = Array.isArray(existing?.gameIds) ? existing.gameIds : [];
    const dedupedIds: string[] = [];

    for (const candidate of rawIds) {
      const normalizedId = String(candidate ?? '').trim();
      if (normalizedId && !seenGameIds.has(normalizedId)) {
        seenGameIds.add(normalizedId);
        dedupedIds.push(normalizedId);
      }
    }

    return {
      id: def.id,
      label,
      gameIds: dedupedIds
    };
  });
}

export function assignGameToTier(
  list: AnnualTierList,
  gameId: string,
  targetTierId: TierId,
  targetIndex?: number
): AnnualTierList {
  const normalizedId = String(gameId);

  const nextTiers = list.tiers.map(row => {
    const withoutGame = row.gameIds.filter(id => id !== normalizedId);
    if (row.id !== targetTierId) {
      return { ...row, gameIds: withoutGame };
    }

    const updatedIds = [...withoutGame];
    if (targetIndex === undefined || targetIndex < 0 || targetIndex >= updatedIds.length) {
      updatedIds.push(normalizedId);
    } else {
      updatedIds.splice(targetIndex, 0, normalizedId);
    }

    return { ...row, gameIds: updatedIds };
  });

  return {
    ...list,
    tiers: nextTiers,
    updatedAt: new Date().toISOString()
  };
}

export function removeGameFromTierList(list: AnnualTierList, gameId: string): AnnualTierList {
  const normalizedId = String(gameId);
  const nextTiers = list.tiers.map(row => ({
    ...row,
    gameIds: row.gameIds.filter(id => id !== normalizedId)
  }));

  return {
    ...list,
    tiers: nextTiers,
    updatedAt: new Date().toISOString()
  };
}

export function reorderGameInTier(
  list: AnnualTierList,
  tierId: TierId,
  gameId: string,
  direction: -1 | 1
): AnnualTierList {
  const normalizedId = String(gameId);

  const nextTiers = list.tiers.map(row => {
    if (row.id !== tierId) return row;

    const currentIndex = row.gameIds.indexOf(normalizedId);
    if (currentIndex === -1) return row;

    const targetIndex = currentIndex + direction;
    if (targetIndex < 0 || targetIndex >= row.gameIds.length) return row;

    const updatedIds = [...row.gameIds];
    [updatedIds[currentIndex], updatedIds[targetIndex]] = [
      updatedIds[targetIndex],
      updatedIds[currentIndex]
    ];

    return { ...row, gameIds: updatedIds };
  });

  return {
    ...list,
    tiers: nextTiers,
    updatedAt: new Date().toISOString()
  };
}

export function updateTierLabel(
  list: AnnualTierList,
  tierId: TierId,
  newLabel: string
): AnnualTierList {
  const fallback = getTierDefinition(tierId).defaultLabel;
  const trimmed = newLabel.trim() || fallback;

  return {
    ...list,
    tiers: list.tiers.map(row => (row.id === tierId ? { ...row, label: trimmed } : row)),
    updatedAt: new Date().toISOString()
  };
}

export function findGameTier(list: AnnualTierList | null, gameId: string): TierId | null {
  if (!list) return null;
  const normalizedId = String(gameId);
  for (const row of list.tiers) {
    if (row.gameIds.includes(normalizedId)) {
      return row.id;
    }
  }
  return null;
}

export function getRankedGameIdSet(list: AnnualTierList | null): ReadonlySet<string> {
  if (!list) return new Set<string>();
  const ids = new Set<string>();
  for (const row of list.tiers) {
    for (const id of row.gameIds) {
      ids.add(id);
    }
  }
  return ids;
}

export function computeTierListStats(
  list: AnnualTierList | null,
  gamesById: ReadonlyMap<string, Videogame>,
  normalizeGenre: (genre?: string) => string = g => g?.trim() || 'Otros'
): TierListStats {
  if (!list) {
    return {
      totalRanked: 0,
      gotyGameId: null,
      topGenre: null,
      averageScore: null,
      distribution: TIER_ORDER.map(id => ({
        id,
        label: getTierDefinition(id).defaultLabel,
        count: 0,
        percentage: 0
      }))
    };
  }

  const validTierCounts = new Map<TierId, { label: string; validIds: string[] }>();
  let totalRanked = 0;

  for (const row of list.tiers) {
    const validIds = row.gameIds.filter(id => gamesById.has(id));
    validTierCounts.set(row.id, { label: row.label, validIds });
    totalRanked += validIds.length;
  }

  const sTierIds = validTierCounts.get('S')?.validIds ?? [];
  const gotyGameId = sTierIds.length > 0 ? sTierIds[0] : null;

  const genreCounts = new Map<string, number>();
  let scoreSum = 0;
  let scoreCount = 0;

  for (const { validIds } of validTierCounts.values()) {
    for (const id of validIds) {
      const game = gamesById.get(id);
      if (!game) continue;
      if (game.genre) {
        const normalized = normalizeGenre(game.genre);
        genreCounts.set(normalized, (genreCounts.get(normalized) ?? 0) + 1);
      }
      if (typeof game.score === 'number' && game.score > 0) {
        scoreSum += game.score;
        scoreCount += 1;
      }
    }
  }

  let topGenre: string | null = null;
  let topGenreCount = 0;
  for (const [genre, count] of genreCounts.entries()) {
    if (count > topGenreCount) {
      topGenre = genre;
      topGenreCount = count;
    }
  }

  const distribution: TierDistributionItem[] = TIER_ORDER.map(id => {
    const entry = validTierCounts.get(id);
    const count = entry?.validIds.length ?? 0;
    const percentage = totalRanked > 0 ? Math.round((count / totalRanked) * 100) : 0;
    return {
      id,
      label: entry?.label ?? getTierDefinition(id).defaultLabel,
      count,
      percentage
    };
  });

  const averageScore = scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : null;

  return {
    totalRanked,
    gotyGameId,
    topGenre,
    averageScore,
    distribution
  };
}

export function getReleaseYear(game: Videogame): number | null {
  if (!game.releaseDate) return null;
  const date = game.releaseDate instanceof Date ? game.releaseDate : new Date(game.releaseDate);
  const year = date.getFullYear();
  return Number.isNaN(year) ? null : year;
}

export function filterPickerGames(
  games: readonly Videogame[],
  options: {
    readonly searchTerm: string;
    readonly filterMode: PickerFilterMode;
    readonly selectedYear: number;
    readonly hideRanked: boolean;
    readonly rankedIds: ReadonlySet<string>;
  }
): Videogame[] {
  const search = options.searchTerm.trim().toLowerCase();

  return games
    .filter(game => {
      const gameId = game.id ? String(game.id) : '';
      if (!gameId) return false;
      if (options.hideRanked && options.rankedIds.has(gameId)) return false;

      if (options.filterMode === 'played' && !(game.annualHours?.[options.selectedYear] ?? 0)) {
        return false;
      }
      if (options.filterMode === 'year' && getReleaseYear(game) !== options.selectedYear) {
        return false;
      }
      if (options.filterMode === 'favorites' && !game.favorite) {
        return false;
      }
      if (options.filterMode === 'hall-of-fame' && !game.hall_of_fame) {
        return false;
      }
      if (options.filterMode === 'playing' && !game.currently_playing) {
        return false;
      }

      if (!search) return true;
      return (
        (game.name?.toLowerCase().includes(search) ?? false) ||
        (game.genre?.toLowerCase().includes(search) ?? false) ||
        (game.platform?.toLowerCase().includes(search) ?? false)
      );
    })
    .sort((a, b) =>
      (b.annualHours?.[options.selectedYear] ?? 0) - (a.annualHours?.[options.selectedYear] ?? 0)
      || (a.name ?? '').localeCompare(b.name ?? '', 'es')
    );
}

export function formatTierListAsText(
  list: AnnualTierList,
  gamesById: ReadonlyMap<string, Videogame>
): string {
  const lines: string[] = [`🏆 ${list.title} (${list.year})`, ''];

  for (const row of list.tiers) {
    const names = row.gameIds
      .map(id => gamesById.get(id)?.name)
      .filter((name): name is string => Boolean(name));

    if (names.length === 0) continue;

    lines.push(`[${row.id}] ${row.label}`);
    names.forEach((name, idx) => {
      const prefix = row.id === 'S' && idx === 0 ? '👑 ' : '• ';
      lines.push(`  ${prefix}${name}`);
    });
    lines.push('');
  }

  return lines.join('\n').trim();
}
