import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { SupabaseService, Videogame } from '../../services/supabase/supabase.service';
import { NotificationService } from '../../services/notification/notification.service';
import { GenreNormalizerService } from '../../services/genre-normalizer/genre-normalizer.service';
import { PlatformNormalizerService } from '../../services/platform-normalizer/platform-normalizer.service';
import {
  DedicationTier,
  PlatformFamily,
  PlatformStat,
  SortMode,
  adjustHours,
  computeHourPercentage,
  computePlatformStats,
  computeRelativeBarWidth,
  getDedicationTier,
  getPlatformFamily,
  sortCurrentlyPlayingGames,
  splitPlatforms
} from './currently-playing.utils';

const MAX_ADDABLE_GAMES = 25;
const SAVED_FLASH_DURATION_MS = 1200;

export interface SortOption {
  readonly mode: SortMode;
  readonly label: string;
}

@Component({
  selector: 'app-currently-playing',
  templateUrl: './currently-playing.component.html',
  styleUrls: ['./currently-playing.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule
  ]
})
export class CurrentlyPlayingComponent implements OnInit, OnDestroy {
  private _supabaseService = inject(SupabaseService);
  private _notificationService = inject(NotificationService);
  private _genreNormalizer = inject(GenreNormalizerService);
  private _platformNormalizer = inject(PlatformNormalizerService);

  private _currentlyPlayingGames = signal<Videogame[]>([]);
  private _loading = signal<boolean>(true);
  private _error = signal<string | null>(null);
  private _isReadOnlyUser = signal<boolean>(false);
  private _editingHours = signal<string | null>(null);
  readonly correctTotal = signal(false);
  private _tempHours = signal<number>(0);
  private _searchTerm = signal<string>('');
  private _activeGenre = signal<string>('Todos');
  private _activePlatform = signal<string>('Todos');
  private _sortMode = signal<SortMode>('hours-desc');
  private _savingGameIds = signal<ReadonlySet<string>>(new Set());
  private _recentlySavedGameId = signal<string | null>(null);
  private _savedFlashTimer: ReturnType<typeof setTimeout> | null = null;
  private _isLightTheme = signal<boolean>(this.readStoredLightTheme());

  private _libraryGames = signal<Videogame[]>([]);
  private _libraryLoading = signal<boolean>(false);
  private _showAddPanel = signal<boolean>(false);
  private _addSearchTerm = signal<string>('');
  private _addingGameId = signal<string | null>(null);

  public readonly sortOptions: readonly SortOption[] = [
    { mode: 'hours-desc', label: 'Más horas' },
    { mode: 'hours-asc', label: 'Menos horas' },
    { mode: 'name', label: 'A-Z' },
    { mode: 'platform', label: 'Plataforma' }
  ];

  public readonly skeletonItems: readonly number[] = [1, 2, 3, 4];

  public readonly currentlyPlayingGames = computed(() => this._currentlyPlayingGames());
  public readonly loading = computed(() => this._loading());
  public readonly error = computed(() => this._error());
  public readonly isReadOnlyUser = computed(() => this._isReadOnlyUser());
  public readonly editingHours = computed(() => this._editingHours());
  public readonly tempHours = computed(() => this._tempHours());
  public readonly searchTerm = computed(() => this._searchTerm());
  public readonly activeGenre = computed(() => this._activeGenre());
  public readonly activePlatform = computed(() => this._activePlatform());
  public readonly sortMode = computed(() => this._sortMode());
  public readonly isLightTheme = computed(() => this._isLightTheme());

  public readonly filteredGames = computed(() => {
    let games = this._currentlyPlayingGames();

    const search = this._searchTerm().toLowerCase().trim();
    if (search) {
      games = games.filter(game =>
        game.name?.toLowerCase().includes(search) ||
        game.description?.toLowerCase().includes(search) ||
        this.platformOf(game).toLowerCase().includes(search)
      );
    }

    if (this._activeGenre() !== 'Todos') {
      games = games.filter(game =>
        this._genreNormalizer.normalizeGenre(game.genre) === this._activeGenre()
      );
    }

    if (this._activePlatform() !== 'Todos') {
      games = games.filter(game =>
        this.platformListOf(game).includes(this._activePlatform())
      );
    }

    return games;
  });

  public readonly visibleGames = computed(() =>
    sortCurrentlyPlayingGames(this.filteredGames(), this._sortMode(), game => this.platformOf(game))
  );

  public readonly totalHours = computed(() =>
    Math.round(
      this._currentlyPlayingGames().reduce((sum, game) => sum + (game.hours_played || 0), 0) * 10
    ) / 10
  );

  public readonly visibleTotalHours = computed(() =>
    Math.round(
      this.visibleGames().reduce((sum, game) => sum + (game.hours_played || 0), 0) * 10
    ) / 10
  );

  public readonly totalDaysLabel = computed(() => {
    const hours = this.totalHours();
    if (hours < 24) {
      return `${Math.round(hours)} h activas`;
    }
    const days = hours / 24;
    return days >= 10 ? `${Math.round(days)} días` : `${days.toFixed(1)} días`;
  });

  public readonly maxHoursOverall = computed(() =>
    this._currentlyPlayingGames().reduce((max, game) => Math.max(max, game.hours_played || 0), 0)
  );

  public readonly topPlayedGame = computed<Videogame | null>(() => {
    const games = this._currentlyPlayingGames();
    if (games.length === 0) return null;
    return games.reduce((leader, current) =>
      (current.hours_played || 0) > (leader.hours_played || 0) ? current : leader
    );
  });

  public readonly platformStats = computed<readonly PlatformStat[]>(() =>
    computePlatformStats(this._currentlyPlayingGames(), game => this.platformOf(game))
  );

  public readonly hasGames = computed(() => this._currentlyPlayingGames().length > 0);
  public readonly hasFilteredGames = computed(() => this.filteredGames().length > 0);

  public readonly uniqueGenres = computed(() => {
    const genres = this._currentlyPlayingGames().map(game => game.genre);
    return this._genreNormalizer.getUniqueNormalizedGenres(genres);
  });

  public readonly uniquePlatforms = computed(() => {
    const platforms = this._currentlyPlayingGames().map(game => game.platform);
    return this._platformNormalizer.getUniquePlatforms(platforms);
  });

  public readonly libraryLoading = computed(() => this._libraryLoading());
  public readonly showAddPanel = computed(() => this._showAddPanel());
  public readonly addSearchTerm = computed(() => this._addSearchTerm());

  public readonly addableGames = computed(() => {
    const playingIds = new Set(this._currentlyPlayingGames().map(game => game.id));
    const search = this._addSearchTerm().toLowerCase().trim();
    let games = this._libraryGames().filter(game => !playingIds.has(game.id));

    if (search) {
      games = games.filter(game => game.name?.toLowerCase().includes(search));
    }

    return games.slice(0, MAX_ADDABLE_GAMES);
  });

  public readonly hasMoreAddableGames = computed(() => {
    const playingIds = new Set(this._currentlyPlayingGames().map(game => game.id));
    const search = this._addSearchTerm().toLowerCase().trim();
    const games = this._libraryGames().filter(game =>
      !playingIds.has(game.id) && (!search || game.name?.toLowerCase().includes(search))
    );
    return games.length > MAX_ADDABLE_GAMES;
  });

  public constructor() {
    effect(() => {
      this.applyThemeClasses(this._isLightTheme());
    });
  }

  public ngOnInit(): void {
    this._isLightTheme.set(this.readStoredLightTheme());
    this.checkReadOnlyUser();
    this.loadCurrentlyPlayingGames();
  }

  public ngOnDestroy(): void {
    if (this._savedFlashTimer) {
      clearTimeout(this._savedFlashTimer);
      this._savedFlashTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.body.classList.remove('light-theme');
      document.querySelector('.main')?.classList.remove('light-theme');
    }
  }

  public platformOf(game: Videogame): string {
    return this._platformNormalizer.normalizePlatform(game.platform);
  }

  public platformListOf(game: Videogame): string[] {
    return splitPlatforms(this.platformOf(game));
  }

  public platformFamilyOf(platform: string): PlatformFamily {
    return getPlatformFamily(platform);
  }

  public primaryFamilyOf(game: Videogame): PlatformFamily {
    const platforms = this.platformListOf(game);
    return platforms.length > 1 ? 'multi' : getPlatformFamily(platforms[0]);
  }

  public genreOf(game: Videogame): string {
    return this._genreNormalizer.normalizeGenre(game.genre);
  }

  public dedicationTierOf(game: Videogame): DedicationTier {
    return getDedicationTier(game.hours_played || 0);
  }

  public hourShareOf(game: Videogame): number {
    return computeHourPercentage(game.hours_played || 0, this.totalHours());
  }

  public barWidthOf(game: Videogame): number {
    return computeRelativeBarWidth(game.hours_played || 0, this.maxHoursOverall());
  }

  public isSaving(gameId: string | undefined): boolean {
    return !!gameId && this._savingGameIds().has(gameId);
  }

  public isRecentlySaved(gameId: string | undefined): boolean {
    return !!gameId && this._recentlySavedGameId() === gameId;
  }

  public togglePlatformFilter(platform: string): void {
    if (this._activePlatform() === platform) {
      this._activePlatform.set('Todos');
    } else {
      this._activePlatform.set(platform);
    }
  }

  public async toggleAddGamePanel(): Promise<void> {
    if (this._showAddPanel()) {
      this.closeAddGamePanel();
    } else {
      await this.openAddGamePanel();
    }
  }

  public async openAddGamePanel(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this._notificationService.error('No tienes permisos para modificar juegos');
      return;
    }

    this._showAddPanel.set(true);
    this._addSearchTerm.set('');

    if (this._libraryGames().length === 0) {
      await this.loadLibraryGames();
    }
  }

  public closeAddGamePanel(): void {
    this._showAddPanel.set(false);
    this._addSearchTerm.set('');
  }

  public updateAddSearchTerm(term: string): void {
    this._addSearchTerm.set(term);
  }

  public isAddingGame(gameId: string | undefined): boolean {
    return !!gameId && this._addingGameId() === gameId;
  }

  public async addGameToCurrentlyPlaying(game: Videogame): Promise<void> {
    if (this._isReadOnlyUser() || !game.id || this._addingGameId()) return;

    const gameId = game.id;
    this._addingGameId.set(gameId);

    try {
      await this._supabaseService.updateGameCurrentlyPlaying(gameId, true);
      this._currentlyPlayingGames.update(games => [{ ...game, currently_playing: true }, ...games]);
      this._notificationService.success(`${game.name} añadido a jugando ahora`);
      this.closeAddGamePanel();
    } catch (error: unknown) {
      console.error('Error adding game to currently playing:', error);
      this._notificationService.error('Error al añadir el juego');
    } finally {
      this._addingGameId.set(null);
    }
  }

  public async toggleCurrentlyPlaying(game: Videogame): Promise<void> {
    if (this._isReadOnlyUser()) {
      this._notificationService.error('No tienes permisos para modificar juegos');
      return;
    }

    if (!game.id) return;

    try {
      const newStatus = !game.currently_playing;
      await this._supabaseService.updateGameCurrentlyPlaying(game.id, newStatus);

      if (newStatus) {
        this._notificationService.success(`${game.name} añadido a juegos en progreso`);
      } else {
        this._notificationService.success(`${game.name} eliminado de juegos en progreso`);
        const updatedGames = this._currentlyPlayingGames().filter(g => g.id !== game.id);
        this._currentlyPlayingGames.set(updatedGames);
      }
    } catch (error: unknown) {
      console.error('Error updating currently playing status:', error);
      this._notificationService.error('Error al actualizar el estado del juego');
    }
  }

  public startEditingHours(gameId: string, currentHours: number): void {
    if (this._isReadOnlyUser()) return;

    this._editingHours.set(gameId);
    this._tempHours.set(currentHours);
    this.correctTotal.set(false);
  }

  public cancelEditingHours(): void {
    this._editingHours.set(null);
    this._tempHours.set(0);
  }

  public updateTempHours(value: number): void {
    const parsed = Number(value);
    this._tempHours.set(Number.isFinite(parsed) ? parsed : 0);
  }

  public adjustTempHours(delta: number): void {
    this._tempHours.set(adjustHours(this._tempHours(), delta));
  }

  public async saveHours(game: Videogame): Promise<void> {
    if (this._isReadOnlyUser() || !game.id) return;

    const newHours = this._tempHours();

    if (newHours < 0) {
      this._notificationService.error('Las horas no pueden ser negativas');
      return;
    }

    const saved = await this.persistHours(game, newHours, this.correctTotal());
    if (saved) {
      this._notificationService.success(`Horas actualizadas para ${game.name}`);
      this.triggerSavedFlash(game.id);
      this.cancelEditingHours();
    }
  }

  public async addHours(game: Videogame, increment: number): Promise<void> {
    if (this._isReadOnlyUser() || !game.id || this.isSaving(game.id)) return;

    const saved = await this.persistHours(game, adjustHours(game.hours_played || 0, increment));
    if (saved) {
      this.triggerSavedFlash(game.id);
    }
  }

  public formatHours(hours: number): string {
    if (!hours || hours <= 0) {
      return '0h';
    }
    return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
  }

  public async refreshGames(): Promise<void> {
    await this.loadCurrentlyPlayingGames();
  }

  public filterByGenre(genre: string): void {
    this._activeGenre.set(genre);
  }

  public filterByPlatform(platform: string): void {
    this._activePlatform.set(platform);
  }

  public setSortMode(mode: SortMode): void {
    this._sortMode.set(mode);
  }

  public updateSearchTerm(term: string): void {
    this._searchTerm.set(term);
  }

  public resetFilters(): void {
    this._searchTerm.set('');
    this._activeGenre.set('Todos');
    this._activePlatform.set('Todos');
  }

  public getActiveFiltersCount(): number {
    let count = 0;
    if (this._searchTerm()) count++;
    if (this._activeGenre() !== 'Todos') count++;
    if (this._activePlatform() !== 'Todos') count++;
    return count;
  }

  public getPlatformIcon(platform: string): string {
    const iconMap: Record<string, string> = {
      'PlayStation 5': 'assets/images/platforms/ps5-official.png',
      'PlayStation 4': 'assets/images/platforms/ps4.svg',
      'PlayStation 3': 'assets/images/platforms/ps3.svg',
      'PlayStation 2': 'assets/images/platforms/ps2.svg',
      'PlayStation': 'assets/images/platforms/ps.svg',
      'PlayStation Portable': 'assets/images/platforms/psp.svg',
      'PlayStation Vita': 'assets/images/platforms/ps-vita.svg',
      'Xbox Series X/S': 'assets/images/platforms/xbox-series-x.svg',
      'Xbox One': 'assets/images/platforms/xbox-one.svg',
      'Xbox 360': 'assets/images/platforms/xbox-360.svg',
      'Xbox': 'assets/images/platforms/xbox.svg',
      'Nintendo Switch': 'data:image/png;base64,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',
      'Nintendo Switch 2': 'assets/images/platforms/switch-2.svg',
      'Nintendo 3DS': 'assets/images/platforms/3ds.svg',
      'Nintendo DS': 'assets/images/platforms/ds.svg',
      'Game Boy Advance': 'assets/images/platforms/game-boy-advance.svg',
      'Game Boy Color': 'assets/images/platforms/game-boy-color.svg',
      'Game Boy': 'assets/images/platforms/game-boy.svg',
      'Nintendo 64': 'assets/images/platforms/n64.svg',
      'GameCube': 'assets/images/platforms/gamecube.svg',
      'Wii': 'assets/images/platforms/wii.svg',
      'Wii U': 'assets/images/platforms/wii-u.svg',
      'SNES': 'assets/images/platforms/snes.svg',
      'NES': 'assets/images/platforms/nes.svg',
      'Sega Genesis': 'assets/images/platforms/sega-genesis.svg',
      'Sega Saturn': 'assets/images/platforms/sega-saturn.svg',
      'Dreamcast': 'assets/images/platforms/dreamcast.svg',
      'PC': 'assets/images/platforms/pc.svg',
      'Steam': 'assets/images/platforms/steam.svg',
      'Steam Deck': 'assets/images/platforms/steam-deck.svg',
      'Mac': 'assets/images/platforms/mac.svg',
      'Mobile': 'assets/images/platforms/mobile.svg',
      'Android': 'assets/images/platforms/android.svg',
      'iOS': 'assets/images/platforms/ios.svg',
      'Sin plataforma': 'assets/images/platforms/unknown.svg',
      'Desconocida': 'assets/images/platforms/unknown.svg'
    };

    if (iconMap[platform]) {
      return iconMap[platform];
    }

    const platformLower = platform.toLowerCase();
    if (platformLower.includes('vita')) return 'assets/images/platforms/ps-vita.svg';
    if (platformLower.includes('psp') || platformLower.includes('portable')) return 'assets/images/platforms/psp.svg';
    if (platformLower.includes('playstation') || platformLower.includes('ps')) return 'assets/images/platforms/ps.svg';
    if (platformLower.includes('xbox')) return 'assets/images/platforms/xbox.svg';
    if (platformLower.includes('switch 2') || platformLower.includes('switch2')) return 'assets/images/platforms/switch-2.svg';
    if (platformLower.includes('3ds')) return 'assets/images/platforms/3ds.svg';
    if (platformLower.includes('ds')) return 'assets/images/platforms/ds.svg';
    if (platformLower.includes('advance') || platformLower.includes('gba')) return 'assets/images/platforms/game-boy-advance.svg';
    if (platformLower.includes('game boy color') || platformLower.includes('gbc')) return 'assets/images/platforms/game-boy-color.svg';
    if (platformLower.includes('game boy') || platformLower.includes('gameboy')) return 'assets/images/platforms/game-boy.svg';
    if (platformLower.includes('64')) return 'assets/images/platforms/n64.svg';
    if (platformLower.includes('gamecube')) return 'assets/images/platforms/gamecube.svg';
    if (platformLower.includes('wii u')) return 'assets/images/platforms/wii-u.svg';
    if (platformLower.includes('wii')) return 'assets/images/platforms/wii.svg';
    if (platformLower.includes('snes') || platformLower.includes('super nintendo')) return 'assets/images/platforms/snes.svg';
    if (platformLower.includes('nes')) return 'assets/images/platforms/nes.svg';
    if (platformLower.includes('nintendo') || platformLower.includes('switch')) return 'assets/images/platforms/switch.svg';
    if (platformLower.includes('dreamcast')) return 'assets/images/platforms/dreamcast.svg';
    if (platformLower.includes('saturn')) return 'assets/images/platforms/sega-saturn.svg';
    if (platformLower.includes('genesis') || platformLower.includes('mega drive') || platformLower.includes('sega')) return 'assets/images/platforms/sega-genesis.svg';
    if (platformLower.includes('pc') || platformLower.includes('steam')) return 'assets/images/platforms/pc.svg';
    if (platformLower.includes('mobile') || platformLower.includes('android') || platformLower.includes('ios')) return 'assets/images/platforms/mobile.svg';

    return 'assets/images/platforms/gaming.svg';
  }

  public isWidePlatformLogo(platform: string): boolean {
    return (
      platform === 'PlayStation 5' ||
      platform === 'PlayStation 4' ||
      platform === 'PlayStation 3' ||
      platform === 'PlayStation 2' ||
      platform === 'PlayStation Portable' ||
      platform === 'PlayStation Vita' ||
      platform === 'Xbox 360' ||
      platform === 'Xbox One' ||
      platform === 'Game Boy Advance' ||
      platform === 'Game Boy Color' ||
      platform === 'Nintendo 3DS' ||
      platform === 'Wii' ||
      platform === 'Wii U'
    );
  }

  private readStoredLightTheme(): boolean {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem('gaming-library-theme') === 'light';
  }

  private applyThemeClasses(isLight: boolean): void {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('light-theme', isLight);
    document.querySelector('.main')?.classList.toggle('light-theme', isLight);
  }

  private triggerSavedFlash(gameId: string): void {
    if (this._savedFlashTimer) {
      clearTimeout(this._savedFlashTimer);
    }
    this._recentlySavedGameId.set(gameId);
    this._savedFlashTimer = setTimeout(() => {
      this._recentlySavedGameId.set(null);
      this._savedFlashTimer = null;
    }, SAVED_FLASH_DURATION_MS);
  }

  private checkReadOnlyUser(): void {
    this._supabaseService.isReadOnlyUser().then(isReadOnly => {
      this._isReadOnlyUser.set(isReadOnly);
    }).catch(() => {
      this._isReadOnlyUser.set(false);
    });
  }

  private async loadCurrentlyPlayingGames(): Promise<void> {
    try {
      this._loading.set(true);
      this._error.set(null);

      const games = await this._supabaseService.getCurrentlyPlayingGames();
      this._currentlyPlayingGames.set(games);
    } catch (error: unknown) {
      console.error('Error loading currently playing games:', error);
      this._error.set('Error al cargar los juegos en progreso');
    } finally {
      this._loading.set(false);
    }
  }

  private async loadLibraryGames(): Promise<void> {
    try {
      this._libraryLoading.set(true);
      const games = await this._supabaseService.getVideogames();
      this._libraryGames.set(games);
    } catch (error: unknown) {
      console.error('Error loading library games:', error);
      this._notificationService.error('Error al cargar tu biblioteca');
    } finally {
      this._libraryLoading.set(false);
    }
  }

  private async persistHours(game: Videogame, newHours: number, correction = false): Promise<boolean> {
    if (!game.id) return false;

    const gameId = game.id;
    this._savingGameIds.update(ids => new Set(ids).add(gameId));

    try {
      const previous = game.hours_played ?? 0;
      await this._supabaseService.updateGameHoursPlayed(gameId, previous, {
        kind: correction || newHours < previous ? 'correct' : 'play', total: newHours
      });
      this._currentlyPlayingGames.update(games => games.map(currentGame =>
        currentGame.id === gameId ? { ...currentGame, hours_played: newHours } : currentGame
      ));
      return true;
    } catch (error: unknown) {
      console.error('Error updating hours played:', error);
      this._notificationService.error(error instanceof Error ? error.message : 'Error al actualizar las horas jugadas');
      return false;
    } finally {
      this._savingGameIds.update(ids => {
        const nextIds = new Set(ids);
        nextIds.delete(gameId);
        return nextIds;
      });
    }
  }
}
