export type TierId = 'S' | 'A' | 'B' | 'C' | 'D';

export type CardDensity = 'poster' | 'compact' | 'full';

export type PickerFilterMode = 'all' | 'played' | 'year' | 'favorites' | 'hall-of-fame' | 'playing';

export interface TierDefinition {
  readonly id: TierId;
  readonly defaultLabel: string;
  readonly subtitle: string;
  readonly icon: string;
  readonly accentColor: string;
}

export interface TierRow {
  readonly id: TierId;
  readonly label: string;
  readonly gameIds: readonly string[];
}

export interface AnnualTierList {
  readonly id?: string;
  readonly year: number;
  readonly title: string;
  readonly tiers: readonly TierRow[];
  readonly updatedAt?: string;
  readonly isPublic?: boolean;
}

export interface TierDistributionItem {
  readonly id: TierId;
  readonly label: string;
  readonly count: number;
  readonly percentage: number;
}

export interface TierListStats {
  readonly totalRanked: number;
  readonly gotyGameId: string | null;
  readonly topGenre: string | null;
  readonly averageScore: number | null;
  readonly distribution: readonly TierDistributionItem[];
}

export const TIER_DEFINITIONS: readonly TierDefinition[] = [
  {
    id: 'S',
    defaultLabel: 'Obra Maestra',
    subtitle: 'Lo inolvidable del año',
    icon: 'auto_awesome',
    accentColor: '#ffd700'
  },
  {
    id: 'A',
    defaultLabel: 'Imprescindible',
    subtitle: 'Excelentes de principio a fin',
    icon: 'local_fire_department',
    accentColor: '#ff5277'
  },
  {
    id: 'B',
    defaultLabel: 'Muy bueno',
    subtitle: 'Grandes experiencias',
    icon: 'bolt',
    accentColor: '#a855f7'
  },
  {
    id: 'C',
    defaultLabel: 'Entretenido',
    subtitle: 'Buenos ratos sin brillar',
    icon: 'thumb_up',
    accentColor: '#38bdf8'
  },
  {
    id: 'D',
    defaultLabel: 'Prescindible',
    subtitle: 'No terminaron de cuajar',
    icon: 'remove_circle_outline',
    accentColor: '#94a3b8'
  }
];

export const TIER_ORDER: readonly TierId[] = ['S', 'A', 'B', 'C', 'D'];
