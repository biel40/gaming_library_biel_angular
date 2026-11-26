import { Videogame } from '../../services/supabase/supabase.service';

export type SortMode = 'hours-desc' | 'hours-asc' | 'name' | 'platform';
export type PlatformFamily =
  | 'playstation'
  | 'nintendo'
  | 'xbox'
  | 'pc'
  | 'mobile'
  | 'multi'
  | 'other';
export type DedicationTier =
  | 'legend'
  | 'veteran'
  | 'active'
  | 'fresh'
  | 'untracked';

export interface PlatformStat {
  readonly platform: string;
  readonly family: PlatformFamily;
  readonly count: number;
  readonly hours: number;
  readonly percentage: number;
}

export function adjustHours(currentHours: number, increment: number): number {
  return Math.max(0, Math.round((currentHours + increment) * 10) / 10);
}

export function sortCurrentlyPlayingGames(
  games: readonly Videogame[],
  mode: SortMode,
  platformLabel: (game: Videogame) => string = game => game.platform || ''
): Videogame[] {
  const sorted = [...games];

  switch (mode) {
    case 'hours-asc':
      return sorted.sort((first, second) => (first.hours_played || 0) - (second.hours_played || 0));
    case 'name':
      return sorted.sort((first, second) => (first.name || '').localeCompare(second.name || '', 'es'));
    case 'platform':
      return sorted.sort((first, second) =>
        platformLabel(first).localeCompare(platformLabel(second), 'es') ||
        (second.hours_played || 0) - (first.hours_played || 0)
      );
    default:
      return sorted.sort((first, second) => (second.hours_played || 0) - (first.hours_played || 0));
  }
}

export function splitPlatforms(normalizedPlatform: string): string[] {
  const parts = normalizedPlatform
    .split(' / ')
    .map(part => part.trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : ['Desconocida'];
}

export function getPlatformFamily(platform: string): PlatformFamily {
  const normalized = platform.toLowerCase();

  if (normalized.includes(' / ')) {
    return 'multi';
  }
  if (normalized.includes('playstation') || normalized === 'ps' || normalized.startsWith('ps')) {
    return 'playstation';
  }
  if (
    normalized.includes('nintendo') ||
    normalized.includes('switch') ||
    normalized.includes('game boy') ||
    normalized.includes('gamecube') ||
    normalized.includes('wii') ||
    normalized === 'snes' ||
    normalized === 'nes'
  ) {
    return 'nintendo';
  }
  if (normalized.includes('xbox')) {
    return 'xbox';
  }
  if (normalized === 'pc' || normalized.includes('steam') || normalized === 'mac') {
    return 'pc';
  }
  if (normalized.includes('android') || normalized.includes('ios') || normalized.includes('mobile')) {
    return 'mobile';
  }

  return 'other';
}

export function getDedicationTier(hours: number): DedicationTier {
  if (!hours || hours <= 0) {
    return 'untracked';
  }
  if (hours >= 200) {
    return 'legend';
  }
  if (hours >= 100) {
    return 'veteran';
  }
  if (hours >= 30) {
    return 'active';
  }
  return 'fresh';
}

export function getDedicationLabel(tier: DedicationTier): string {
  switch (tier) {
    case 'legend':
      return 'Leyenda';
    case 'veteran':
      return 'Veterano';
    case 'active':
      return 'En racha';
    case 'fresh':
      return 'En curso';
    default:
      return 'Sin horas';
  }
}

export function computeHourPercentage(hours: number, totalHours: number): number {
  if (!hours || hours <= 0 || !totalHours || totalHours <= 0) {
    return 0;
  }
  return Math.round((hours / totalHours) * 100);
}

export function computeRelativeBarWidth(hours: number, maxHours: number): number {
  if (!hours || hours <= 0 || !maxHours || maxHours <= 0) {
    return 0;
  }
  const rawPercent = (hours / maxHours) * 100;
  return Math.min(100, Math.max(6, Math.round(rawPercent)));
}

export function computePlatformStats(
  games: readonly Videogame[],
  platformResolver: (game: Videogame) => string
): PlatformStat[] {
  const buckets = new Map<string, { count: number; hours: number }>();

  for (const game of games) {
    const platforms = splitPlatforms(platformResolver(game));
    const hours = game.hours_played || 0;
    const shareHours = hours / platforms.length;

    for (const platform of platforms) {
      const current = buckets.get(platform) ?? { count: 0, hours: 0 };
      buckets.set(platform, {
        count: current.count + 1,
        hours: current.hours + shareHours
      });
    }
  }

  const weightedTotalHours = Array.from(buckets.values()).reduce((sum, entry) => sum + entry.hours, 0);
  const totalGameRefs = Array.from(buckets.values()).reduce((sum, entry) => sum + entry.count, 0);

  return Array.from(buckets.entries())
    .map(([platform, data]) => {
      const roundedHours = Math.round(data.hours);
      const percentage = weightedTotalHours > 0
        ? Math.round((data.hours / weightedTotalHours) * 100)
        : totalGameRefs > 0
          ? Math.round((data.count / totalGameRefs) * 100)
          : 0;

      return {
        platform,
        family: getPlatformFamily(platform),
        count: data.count,
        hours: roundedHours,
        percentage
      };
    })
    .sort((first, second) =>
      second.hours - first.hours ||
      second.count - first.count ||
      first.platform.localeCompare(second.platform, 'es')
    );
}
