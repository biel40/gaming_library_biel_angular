import { describe, expect, it } from 'vitest';
import { Videogame } from '../../services/supabase/supabase.service';
import {
  assignGameToTier,
  computeTierListStats,
  createDefaultTierList,
  filterPickerGames,
  findGameTier,
  formatTierListAsText,
  getRankedGameIdSet,
  normalizeTierRows,
  removeGameFromTierList,
  reorderGameInTier,
  updateTierLabel
} from './tier-list.utils';
import { buildPosterFilename, formatPosterSummary, getPosterRows } from './tier-list-poster.util';

const sampleGames: Videogame[] = [
  {
    id: '1',
    name: 'Fire Emblem: Fortune\'s Weave',
    genre: 'Role-playing (RPG)',
    platform: 'Nintendo Switch 2',
    releaseDate: new Date('2026-09-17'),
    favorite: true,
    hall_of_fame: true,
    score: 9.5
  },
  {
    id: '2',
    name: 'Metaphor: ReFantazio',
    genre: 'JRPG',
    platform: 'PlayStation 5',
    releaseDate: new Date('2024-10-11'),
    favorite: true,
    currently_playing: true,
    score: 9
  },
  {
    id: '3',
    name: 'Elden Ring',
    genre: 'Action',
    platform: 'PC',
    releaseDate: new Date('2022-02-25'),
    favorite: false,
    score: 10
  }
];

const gamesById = new Map<string, Videogame>(
  sampleGames.map(game => [String(game.id), game])
);

describe('tier-list.utils', () => {
  it('keeps the public page and PNG summary free of repeated year and author details', () => {
    expect(formatPosterSummary('Tier List - Biel40 - 2026', 2026, 17, 'biel40')).toBe('17 juegos');
    expect(formatPosterSummary('Mi selección', 2026, 1, 'Biel40')).toBe('1 juego  ·  2026  ·  Biel40');
    expect(formatPosterSummary('Tier List 2026', 2026, 0, null)).toBe('0 juegos');
  });

  it('keeps ranked games in order and skips unavailable games and empty tiers when sharing', () => {
    const list = createDefaultTierList(2026);
    const tiers = normalizeTierRows([
      { id: 'S', gameIds: ['missing', '3', '1'] },
      { id: 'A', gameIds: ['unknown'] }
    ]);
    const rows = getPosterRows({ ...list, tiers }, gamesById);
    expect(rows).toEqual([{ row: tiers[0], games: [sampleGames[2], sampleGames[0]] }]);
  });

  it('creates a default annual tier list with S, A, B, C, D rows', () => {
    const list = createDefaultTierList(2026);
    expect(list.year).toBe(2026);
    expect(list.title).toBe('Tier List 2026');
    expect(list.tiers.map(row => row.id)).toEqual(['S', 'A', 'B', 'C', 'D']);
    expect(list.tiers.every(row => row.gameIds.length === 0)).toBe(true);
  });

  it('assigns and moves games between tiers without leaving duplicates', () => {
    let list = createDefaultTierList(2026);
    list = assignGameToTier(list, '1', 'S');
    list = assignGameToTier(list, '2', 'S');
    list = assignGameToTier(list, '1', 'A');

    expect(findGameTier(list, '1')).toBe('A');
    expect(findGameTier(list, '2')).toBe('S');
    expect(list.tiers.find(row => row.id === 'S')?.gameIds).toEqual(['2']);
    expect(list.tiers.find(row => row.id === 'A')?.gameIds).toEqual(['1']);
  });

  it('inserts a game at a specific index and reorders within a tier', () => {
    let list = createDefaultTierList(2026);
    list = assignGameToTier(list, '1', 'S');
    list = assignGameToTier(list, '2', 'S');
    list = assignGameToTier(list, '3', 'S', 1);

    expect(list.tiers.find(row => row.id === 'S')?.gameIds).toEqual(['1', '3', '2']);

    list = reorderGameInTier(list, 'S', '3', -1);
    expect(list.tiers.find(row => row.id === 'S')?.gameIds).toEqual(['3', '1', '2']);

    list = removeGameFromTierList(list, '1');
    expect(list.tiers.find(row => row.id === 'S')?.gameIds).toEqual(['3', '2']);
  });

  it('normalizes malformed tier rows and removes duplicate game ids across tiers', () => {
    const rows = normalizeTierRows([
      { id: 's', label: 'Legendario', gameIds: ['1', '2', '1'] },
      { id: 'A', label: '   ', gameIds: ['2', '3'] }
    ]);

    expect(rows.map(r => r.id)).toEqual(['S', 'A', 'B', 'C', 'D']);
    expect(rows[0].label).toBe('Legendario');
    expect(rows[0].gameIds).toEqual(['1', '2']);
    expect(rows[1].label).toBe('Imprescindible');
    expect(rows[1].gameIds).toEqual(['3']);
  });

  it('computes stats, GOTY pick, top genre, average score, and distribution', () => {
    let list = createDefaultTierList(2026);
    list = assignGameToTier(list, '1', 'S');
    list = assignGameToTier(list, '2', 'A');
    list = assignGameToTier(list, '3', 'B');

    const stats = computeTierListStats(list, gamesById, g => (g === 'Role-playing (RPG)' ? 'RPG' : g || 'Otros'));

    expect(stats.totalRanked).toBe(3);
    expect(stats.gotyGameId).toBe('1');
    expect(stats.averageScore).toBe(9.5);
    expect(stats.distribution.find(d => d.id === 'S')?.count).toBe(1);
    expect(stats.distribution.find(d => d.id === 'A')?.count).toBe(1);
    expect(stats.distribution.find(d => d.id === 'B')?.count).toBe(1);
  });

  it('ranks by the selected year, keeping untracked games alphabetical and ignoring lifetime totals', () => {
    const games = [
      { id: 'a', name: 'Alpha', hours_played: 200 },
      { id: 'b', name: 'Beta', annualHours: { 2025: 20, 2026: 0.5 } },
      { id: 'c', name: 'Charlie', annualHours: { 2025: 2, 2026: 6 } },
      { id: 'd', name: 'Delta', annualHours: { 2025: 80 } }
    ];
    const options = { searchTerm: '', selectedYear: 2026, hideRanked: true, rankedIds: new Set<string>() };
    expect(filterPickerGames(games, { ...options, filterMode: 'all' }).map(g => g.id)).toEqual(['c','b','a','d']);
    expect(filterPickerGames(games, { ...options, filterMode: 'played' }).map(g => g.id)).toEqual(['c','b']);
    options.rankedIds.add('b');
    expect(filterPickerGames(games, { ...options, selectedYear: 2025, filterMode: 'played' })
      .map(g => g.id)).toEqual(['d','c']);
  });

  it('filters picker games by year, favorites, search, and ranked state', () => {
    let list = createDefaultTierList(2026);
    list = assignGameToTier(list, '1', 'S');
    const rankedIds = getRankedGameIdSet(list);

    const byYear = filterPickerGames(sampleGames, {
      searchTerm: '',
      filterMode: 'year',
      selectedYear: 2026,
      hideRanked: false,
      rankedIds
    });
    expect(byYear.map(g => g.id)).toEqual(['1']);

    const unrankedOnly = filterPickerGames(sampleGames, {
      searchTerm: '',
      filterMode: 'all',
      selectedYear: 2026,
      hideRanked: true,
      rankedIds
    });
    expect(unrankedOnly.map(g => g.id)).toEqual(['3', '2']);

    const bySearch = filterPickerGames(sampleGames, {
      searchTerm: 'metaphor',
      filterMode: 'playing',
      selectedYear: 2026,
      hideRanked: false,
      rankedIds
    });
    expect(bySearch.map(g => g.id)).toEqual(['2']);
  });

  it('updates tier labels and formats a clean shareable summary', () => {
    let list = createDefaultTierList(2026, 'Mis Juegos 2026');
    list = updateTierLabel(list, 'S', 'Joyas 2026');
    list = assignGameToTier(list, '1', 'S');
    list = assignGameToTier(list, '2', 'A');

    const text = formatTierListAsText(list, gamesById);
    expect(text).toContain('Mis Juegos 2026 (2026)');
    expect(text).toContain('[S] Joyas 2026');
    expect(text).toContain('👑 Fire Emblem: Fortune\'s Weave');
    expect(text).toContain('• Metaphor: ReFantazio');
  });

  it('builds a clean slugged PNG filename for poster exports', () => {
    const list = createDefaultTierList(2026, 'Tier List - Biel40 - Año 2026!');
    expect(buildPosterFilename(list)).toBe('tier-list-biel40-ano-2026.png');
  });
});
