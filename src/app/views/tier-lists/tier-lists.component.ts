import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { GameCardComponent } from '../../components/game-card/game-card.component';
import { GenreNormalizerService } from '../../services/genre-normalizer/genre-normalizer.service';
import { NotificationService } from '../../services/notification/notification.service';
import { SupabaseService, Videogame } from '../../services/supabase/supabase.service';
import {
  AnnualTierList,
  CardDensity,
  PickerFilterMode,
  TIER_DEFINITIONS,
  TIER_ORDER,
  TierDefinition,
  TierId,
  TierRow
} from './tier-list.models';
import { TierListStorageService } from './tier-list-storage.service';
import { AnnualHoursEditorComponent } from './annual-hours-editor.component';
import { TierListShareSheetComponent } from './tier-list-share-sheet.component';
import {
  assignGameToTier,
  computeTierListStats,
  createDefaultTierList,
  filterPickerGames,
  findGameTier,
  formatTierListAsText,
  getRankedGameIdSet,
  getReleaseYear,
  getTierDefinition,
  removeGameFromTierList,
  reorderGameInTier,
  updateTierLabel
} from './tier-list.utils';

const THEME_STORAGE_KEY = 'gaming-library-theme';
const DENSITY_STORAGE_KEY = 'gaming-library-tier-density';
const DEFAULT_YEAR = new Date().getFullYear();

@Component({
  selector: 'app-tier-lists',
  templateUrl: './tier-lists.component.html',
  styleUrls: ['./tier-lists.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    GameCardComponent,
    AnnualHoursEditorComponent,
    TierListShareSheetComponent
  ]
})
export class TierListsComponent implements OnInit, OnDestroy {
  private readonly _supabaseService = inject(SupabaseService);
  private readonly _storageService = inject(TierListStorageService);
  private readonly _notificationService = inject(NotificationService);
  private readonly _genreNormalizer = inject(GenreNormalizerService);
  private readonly _router = inject(Router);

  private readonly _loading = signal<boolean>(true);
  private readonly _saving = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);
  private readonly _isReadOnly = signal<boolean>(false);
  private readonly _theme = signal<'dark' | 'light'>(this.readStoredTheme());
  private readonly _cardDensity = signal<CardDensity>(this.readStoredDensity());
  private readonly _presentationMode = signal<boolean>(true);
  private readonly _telemetryExpanded = signal<boolean>(!this.isMobileViewport());

  private readonly _libraryGames = signal<Videogame[]>([]);
  readonly libraryGames = this._libraryGames.asReadonly();
  readonly editingHours = signal(false);
  readonly historyLoaded = signal(false);

  applyHours(updated: Map<string, Videogame>): void {
    this._libraryGames.update(games => games.map(game => updated.get(String(game.id)) ?? game));
  }
  private readonly _tierLists = signal<AnnualTierList[]>([]);
  private readonly _selectedYear = signal<number>(DEFAULT_YEAR);

  private readonly _editingTitle = signal<boolean>(false);
  private readonly _titleDraft = signal<string>('');
  private readonly _editingTierId = signal<TierId | null>(null);
  private readonly _tierLabelDraft = signal<string>('');

  private readonly _showCreateYearModal = signal<boolean>(false);
  private readonly _newYearDraft = signal<number>(DEFAULT_YEAR);
  private readonly _newTitleDraft = signal<string>('');
  private readonly _showDeleteYearModal = signal<boolean>(false);
  private readonly _showShareSheet = signal<boolean>(false);

  private readonly _showPickerModal = signal<boolean>(false);
  private readonly _pickerTargetTier = signal<TierId | null>(null);
  private readonly _pickerSearch = signal<string>('');
  private readonly _pickerFilterMode = signal<PickerFilterMode>('all');
  private readonly _pickerHideRanked = signal<boolean>(true);

  private readonly _activeCardGameId = signal<string | null>(null);

  private readonly _draggedGameId = signal<string | null>(null);
  private readonly _dragOverTierId = signal<TierId | null>(null);
  private readonly _dragOverGameId = signal<string | null>(null);

  public readonly tierDefinitions: readonly TierDefinition[] = TIER_DEFINITIONS;
  public readonly tierOrder: readonly TierId[] = TIER_ORDER;
  public readonly currentYear: number = DEFAULT_YEAR;

  public readonly loading = this._loading.asReadonly();
  public readonly saving = this._saving.asReadonly();
  public readonly error = this._error.asReadonly();
  public readonly isReadOnly = this._isReadOnly.asReadonly();
  public readonly theme = this._theme.asReadonly();
  public readonly isLightTheme = computed(() => this._theme() === 'light');
  public readonly cardDensity = this._cardDensity.asReadonly();
  public readonly isPosterView = computed<boolean>(() => this._cardDensity() === 'poster');
  public readonly telemetryExpanded = this._telemetryExpanded.asReadonly();
  /** Presentation is the default landing view; it only applies once there is something ranked to show. */
  public readonly presentationMode = computed<boolean>(
    () => this._presentationMode() && !this._loading() && this.stats().totalRanked > 0
  );
  public readonly storageMode = this._storageService.storageMode;

  public readonly tierLists = this._tierLists.asReadonly();
  public readonly selectedYear = this._selectedYear.asReadonly();

  public readonly editingTitle = this._editingTitle.asReadonly();
  public readonly titleDraft = this._titleDraft.asReadonly();
  public readonly editingTierId = this._editingTierId.asReadonly();
  public readonly tierLabelDraft = this._tierLabelDraft.asReadonly();

  public readonly showCreateYearModal = this._showCreateYearModal.asReadonly();
  public readonly newYearDraft = this._newYearDraft.asReadonly();
  public readonly newTitleDraft = this._newTitleDraft.asReadonly();
  public readonly showDeleteYearModal = this._showDeleteYearModal.asReadonly();
  public readonly showShareSheet = this._showShareSheet.asReadonly();

  public readonly showPickerModal = this._showPickerModal.asReadonly();
  public readonly pickerTargetTier = this._pickerTargetTier.asReadonly();
  public readonly pickerSearch = this._pickerSearch.asReadonly();
  public readonly pickerFilterMode = this._pickerFilterMode.asReadonly();
  public readonly pickerHideRanked = this._pickerHideRanked.asReadonly();

  public readonly draggedGameId = this._draggedGameId.asReadonly();
  public readonly dragOverTierId = this._dragOverTierId.asReadonly();
  public readonly dragOverGameId = this._dragOverGameId.asReadonly();

  public readonly gamesById = computed<ReadonlyMap<string, Videogame>>(() => {
    const map = new Map<string, Videogame>();
    for (const game of this._libraryGames()) {
      if (game.id !== undefined && game.id !== null) {
        map.set(String(game.id), game);
      }
    }
    return map;
  });

  public readonly activeTierList = computed<AnnualTierList | null>(() => {
    const lists = this._tierLists();
    if (lists.length === 0) return null;
    const year = this._selectedYear();
    return lists.find(item => item.year === year) ?? lists[0];
  });

  public readonly visibleTiers = computed<readonly TierRow[]>(() => {
    const list = this.activeTierList();
    if (!list) return [];
    if (!this.presentationMode()) return list.tiers;
    return list.tiers.filter(row => this.getGamesForTier(row).length > 0);
  });

  public readonly rankedGameIds = computed<ReadonlySet<string>>(() =>
    getRankedGameIdSet(this.activeTierList())
  );

  public readonly stats = computed(() =>
    computeTierListStats(this.activeTierList(), this.gamesById(), genre =>
      this._genreNormalizer.normalizeGenre(genre)
    )
  );

  public readonly gotyGame = computed<Videogame | null>(() => {
    const gotyId = this.stats().gotyGameId;
    if (!gotyId) return null;
    return this.gamesById().get(gotyId) ?? null;
  });

  public readonly yearReleaseCount = computed<number>(() => {
    const year = this._selectedYear();
    return this._libraryGames().filter(game => getReleaseYear(game) === year).length;
  });

  public readonly filteredPickerGames = computed<Videogame[]>(() =>
    filterPickerGames(this._libraryGames(), {
      searchTerm: this._pickerSearch(),
      filterMode: this._pickerFilterMode(),
      selectedYear: this._selectedYear(),
      hideRanked: this._pickerHideRanked(),
      rankedIds: this.rankedGameIds()
    })
  );

  public readonly activeCardGame = computed<Videogame | null>(() => {
    const id = this._activeCardGameId();
    if (!id) return null;
    return this.gamesById().get(id) ?? null;
  });

  public readonly activeCardTier = computed<TierId | null>(() => {
    const id = this._activeCardGameId();
    if (!id) return null;
    return findGameTier(this.activeTierList(), id);
  });

  public readonly activeCardIndexInTier = computed<number>(() => {
    const id = this._activeCardGameId();
    const tierId = this.activeCardTier();
    const list = this.activeTierList();
    if (!id || !tierId || !list) return -1;
    const row = list.tiers.find(t => t.id === tierId);
    return row ? row.gameIds.indexOf(id) : -1;
  });

  public readonly activeCardTierLength = computed<number>(() => {
    const tierId = this.activeCardTier();
    const list = this.activeTierList();
    if (!tierId || !list) return 0;
    const row = list.tiers.find(t => t.id === tierId);
    return row ? row.gameIds.length : 0;
  });

  public readonly suggestedYears = computed<number[]>(() => {
    const existingYears = new Set(this._tierLists().map(list => list.year));
    const candidates: number[] = [];
    for (let y = DEFAULT_YEAR + 1; y >= DEFAULT_YEAR - 6; y--) {
      if (!existingYears.has(y)) {
        candidates.push(y);
      }
    }
    return candidates.slice(0, 6);
  });

  public readonly canEdit = computed<boolean>(
    () => !this._isReadOnly() && !this.presentationMode()
  );

  public ngOnInit(): void {
    this.applyThemeClasses(this._theme() === 'light');
    void this.initialize();
  }

  public ngOnDestroy(): void {
    this.applyThemeClasses(false);
  }

  @HostListener('document:keydown.escape')
  public onEscapePressed(): void {
    if (this._showShareSheet()) {
      this.closeShareSheet();
      return;
    }
    if (this.editingHours()) return;
    if (this._activeCardGameId()) {
      this.closeCardActionSheet();
      return;
    }
    if (this._showPickerModal()) {
      this.closePickerModal();
      return;
    }
    if (this._showCreateYearModal()) {
      this.closeCreateYearModal();
      return;
    }
    if (this._showDeleteYearModal()) {
      this.closeDeleteYearModal();
      return;
    }
    if (this._editingTitle()) {
      this.cancelTitleEdit();
      return;
    }
    if (this._editingTierId()) {
      this.cancelTierLabelEdit();
      return;
    }
    if (this.presentationMode()) {
      this._presentationMode.set(false);
    }
  }

  public getGamesForTier(row: TierRow): Videogame[] {
    const map = this.gamesById();
    const games: Videogame[] = [];
    for (const id of row.gameIds) {
      const game = map.get(id);
      if (game) {
        games.push(game);
      }
    }
    return games;
  }

  public getTierCountForList(list: AnnualTierList): number {
    const map = this.gamesById();
    let count = 0;
    for (const row of list.tiers) {
      for (const id of row.gameIds) {
        if (map.has(id)) count += 1;
      }
    }
    return count;
  }

  public getTierSubtitle(tierId: TierId): string {
    return getTierDefinition(tierId).subtitle;
  }

  public getTierIcon(tierId: TierId): string {
    return getTierDefinition(tierId).icon;
  }

  public getGameTierId(gameId: string | undefined): TierId | null {
    if (!gameId) return null;
    return findGameTier(this.activeTierList(), String(gameId));
  }

  public getGameReleaseYear(game: Videogame): number | null {
    return getReleaseYear(game);
  }

  public selectYear(year: number): void {
    this._selectedYear.set(year);
    this._editingTitle.set(false);
    this._editingTierId.set(null);
    this._activeCardGameId.set(null);
  }

  public toggleCardDensity(): void {
    this.setCardDensity(this._cardDensity() === 'poster' ? 'full' : 'poster');
  }

  public toggleTelemetry(): void {
    this._telemetryExpanded.update(value => !value);
  }

  public setCardDensity(density: CardDensity): void {
    this._cardDensity.set(density);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(DENSITY_STORAGE_KEY, density);
      } catch {
        // Ignore storage errors
      }
    }
  }

  public togglePresentationMode(): void {
    const next = !this.presentationMode();
    this._presentationMode.set(next);
    if (next) {
      this._editingTitle.set(false);
      this._editingTierId.set(null);
      this._activeCardGameId.set(null);
      this._showPickerModal.set(false);
    }
  }

  public toggleTheme(): void {
    const next: 'dark' | 'light' = this._theme() === 'dark' ? 'light' : 'dark';
    this._theme.set(next);
    this.applyThemeClasses(next === 'light');
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
    }
  }

  public retryLoad(): void {
    void this.initialize();
  }

  public startTitleEdit(): void {
    const list = this.activeTierList();
    if (!list || !this.canEdit()) return;
    this._titleDraft.set(list.title);
    this._editingTitle.set(true);
  }

  public updateTitleDraft(value: string): void {
    this._titleDraft.set(value);
  }

  public cancelTitleEdit(): void {
    this._editingTitle.set(false);
  }

  public saveTitleEdit(): void {
    const list = this.activeTierList();
    if (!list || !this.canEdit()) return;
    const trimmed = this._titleDraft().trim() || `Tier List ${list.year}`;
    this._editingTitle.set(false);
    if (trimmed === list.title) return;
    void this.commitTierListUpdate({ ...list, title: trimmed, updatedAt: new Date().toISOString() });
  }

  public startTierLabelEdit(row: TierRow): void {
    if (!this.canEdit()) return;
    this._editingTierId.set(row.id);
    this._tierLabelDraft.set(row.label);
  }

  public updateTierLabelDraft(value: string): void {
    this._tierLabelDraft.set(value);
  }

  public cancelTierLabelEdit(): void {
    this._editingTierId.set(null);
  }

  public saveTierLabelEdit(tierId: TierId): void {
    const list = this.activeTierList();
    if (!list || !this.canEdit()) return;
    const updated = updateTierLabel(list, tierId, this._tierLabelDraft());
    this._editingTierId.set(null);
    void this.commitTierListUpdate(updated);
  }

  public openCreateYearModal(): void {
    if (this._isReadOnly()) return;
    const suggested = this.suggestedYears()[0] ?? DEFAULT_YEAR;
    this._newYearDraft.set(suggested);
    this._newTitleDraft.set('');
    this._showCreateYearModal.set(true);
  }

  public closeCreateYearModal(): void {
    this._showCreateYearModal.set(false);
  }

  public setNewYearDraft(value: number): void {
    this._newYearDraft.set(Number(value));
  }

  public setNewTitleDraft(value: string): void {
    this._newTitleDraft.set(value);
  }

  public createYearTierList(): void {
    if (this._isReadOnly()) return;
    const year = Math.trunc(Number(this._newYearDraft()));
    if (!Number.isFinite(year) || year < 1970 || year > 2100) {
      this._notificationService.error('Introduce un año válido entre 1970 y 2100.');
      return;
    }

    const existing = this._tierLists().find(item => item.year === year);
    if (existing) {
      this._selectedYear.set(year);
      this._showCreateYearModal.set(false);
      this._notificationService.info(`La Tier List de ${year} ya existe.`);
      return;
    }

    const newList = createDefaultTierList(year, this._newTitleDraft());
    this._showCreateYearModal.set(false);
    this._selectedYear.set(year);
    void this.commitTierListUpdate(newList, `Tier List ${year} creada`);
  }

  public openDeleteYearModal(): void {
    if (this._isReadOnly() || this._tierLists().length <= 1) return;
    this._showDeleteYearModal.set(true);
  }

  public closeDeleteYearModal(): void {
    this._showDeleteYearModal.set(false);
  }

  public confirmDeleteActiveYear(): void {
    const list = this.activeTierList();
    if (!list || this._isReadOnly()) return;
    this._showDeleteYearModal.set(false);
    void this.deleteYearList(list.year);
  }

  public openPickerModal(targetTier: TierId | null = null): void {
    if (!this.canEdit()) return;
    this._pickerTargetTier.set(targetTier);
    this._pickerHideRanked.set(true);
    this._pickerSearch.set('');
    this._pickerFilterMode.set('all');
    this._showPickerModal.set(true);
  }

  public closePickerModal(): void {
    this._showPickerModal.set(false);
    this._pickerTargetTier.set(null);
  }

  public updatePickerSearch(value: string): void {
    this._pickerSearch.set(value);
  }

  public setPickerFilterMode(mode: PickerFilterMode): void {
    this._pickerFilterMode.set(mode);
  }

  public togglePickerHideRanked(): void {
    this._pickerHideRanked.update(value => !value);
  }

  public assignFromPicker(game: Videogame, tierId: TierId): void {
    const list = this.activeTierList();
    if (!list || !game.id || this._isReadOnly()) return;

    const gameId = String(game.id);
    const currentTier = findGameTier(list, gameId);
    if (currentTier === tierId) {
      const updated = removeGameFromTierList(list, gameId);
      void this.commitTierListUpdate(updated);
      return;
    }

    const updated = assignGameToTier(list, gameId, tierId);
    void this.commitTierListUpdate(updated);
  }

  public handleCardClick(game: Videogame): void {
    if (!game.id) return;
    if (!this.canEdit()) {
      void this._router.navigate(['/game', game.id]);
      return;
    }
    this._activeCardGameId.set(String(game.id));
  }

  public closeCardActionSheet(): void {
    this._activeCardGameId.set(null);
  }

  public moveCardToTier(gameId: string, tierId: TierId): void {
    const list = this.activeTierList();
    if (!list || !this.canEdit()) return;
    const updated = assignGameToTier(list, gameId, tierId);
    void this.commitTierListUpdate(updated);
  }

  public moveCardOrder(gameId: string, tierId: TierId, direction: -1 | 1, event?: Event): void {
    event?.stopPropagation();
    const list = this.activeTierList();
    if (!list || !this.canEdit()) return;
    const updated = reorderGameInTier(list, tierId, gameId, direction);
    void this.commitTierListUpdate(updated);
  }

  public removeCardFromList(gameId: string, event?: Event): void {
    event?.stopPropagation();
    const list = this.activeTierList();
    if (!list || !this.canEdit()) return;
    const updated = removeGameFromTierList(list, gameId);
    if (this._activeCardGameId() === gameId) {
      this._activeCardGameId.set(null);
    }
    void this.commitTierListUpdate(updated);
  }

  public navigateToGame(gameId: string | undefined, event?: Event): void {
    event?.stopPropagation();
    if (!gameId) return;
    this._activeCardGameId.set(null);
    void this._router.navigate(['/game', gameId]);
  }

  public onCardDragStart(event: DragEvent, gameId: string): void {
    if (!this.canEdit()) {
      event.preventDefault();
      return;
    }
    this._draggedGameId.set(gameId);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', gameId);
    }
  }

  public onCardDragEnd(): void {
    this.clearDragState();
  }

  public onTierDragOver(event: DragEvent, tierId: TierId): void {
    if (!this.canEdit() || !this._draggedGameId()) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    if (this._dragOverTierId() !== tierId) {
      this._dragOverTierId.set(tierId);
    }
  }

  public onCardDragOver(event: DragEvent, tierId: TierId, targetGameId: string): void {
    if (!this.canEdit() || !this._draggedGameId()) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    this._dragOverTierId.set(tierId);
    if (this._draggedGameId() !== targetGameId) {
      this._dragOverGameId.set(targetGameId);
    }
  }

  public onTierDrop(event: DragEvent, tierId: TierId): void {
    event.preventDefault();
    const draggedId = this._draggedGameId() || event.dataTransfer?.getData('text/plain');
    const list = this.activeTierList();
    this.clearDragState();

    if (!draggedId || !list || !this.canEdit()) return;
    const updated = assignGameToTier(list, draggedId, tierId);
    void this.commitTierListUpdate(updated);
  }

  public onCardDrop(event: DragEvent, tierId: TierId, targetGameId: string): void {
    event.preventDefault();
    event.stopPropagation();
    const draggedId = this._draggedGameId() || event.dataTransfer?.getData('text/plain');
    const list = this.activeTierList();
    this.clearDragState();

    if (!draggedId || !list || !this.canEdit() || draggedId === targetGameId) return;

    const targetRow = list.tiers.find(row => row.id === tierId);
    const filteredIds = (targetRow?.gameIds ?? []).filter(id => id !== draggedId);
    const targetIndex = filteredIds.indexOf(targetGameId);

    const updated = assignGameToTier(
      list,
      draggedId,
      tierId,
      targetIndex >= 0 ? targetIndex : undefined
    );
    void this.commitTierListUpdate(updated);
  }

  public openShareSheet(): void {
    const list = this.activeTierList();
    if (!list || this.stats().totalRanked === 0) {
      this._notificationService.info('Añade al menos un juego antes de compartir tu Tier List.');
      return;
    }
    this._showShareSheet.set(true);
  }

  public closeShareSheet(): void {
    this._showShareSheet.set(false);
  }

  public onSharedTierListUpdated(updated: AnnualTierList): void {
    this._tierLists.update(lists =>
      lists.map(item => (item.year === updated.year ? updated : item))
    );
  }

  public async copySummaryToClipboard(): Promise<void> {
    const list = this.activeTierList();
    if (!list || this.stats().totalRanked === 0) {
      this._notificationService.info('Añade al menos un juego antes de compartir tu Tier List.');
      return;
    }

    const summary = formatTierListAsText(list, this.gamesById());
    try {
      await navigator.clipboard.writeText(summary);
      this._notificationService.success('Resumen de la Tier List copiado al portapapeles');
    } catch {
      this._notificationService.error('No se pudo copiar al portapapeles');
    }
  }

  private clearDragState(): void {
    this._draggedGameId.set(null);
    this._dragOverTierId.set(null);
    this._dragOverGameId.set(null);
  }

  private async initialize(): Promise<void> {
    this._loading.set(true);
    this._error.set(null);

    try {
      const [isReadOnly, games, lists] = await Promise.all([
        this._supabaseService.isReadOnlyUser(),
        this._supabaseService.getVideogames(),
        this._storageService.loadAll()
      ]);

      this._isReadOnly.set(isReadOnly);
      if (!isReadOnly) {
        try {
          const history = await this._supabaseService.getAnnualHours();
          this._libraryGames.set(games.map(game => ({ ...game, annualHours: history[String(game.id)] })));
          this.historyLoaded.set(true);
        } catch {
          this._libraryGames.set(games);
          this._notificationService.info('Historial de horas no disponible. Se muestran los juegos por título.');
        }
      } else {
        this._libraryGames.set(games);
      }

      if (lists.length === 0) {
        const defaultList = createDefaultTierList(DEFAULT_YEAR);
        this._tierLists.set([defaultList]);
        this._selectedYear.set(DEFAULT_YEAR);
      } else {
        this._tierLists.set(lists);
        const hasCurrentYear = lists.some(item => item.year === DEFAULT_YEAR);
        this._selectedYear.set(hasCurrentYear ? DEFAULT_YEAR : lists[0].year);
      }
    } catch (err: unknown) {
      console.error('Error loading tier lists:', err);
      this._error.set('No se pudieron cargar las Tier Lists. Inténtalo de nuevo.');
    } finally {
      this._loading.set(false);
    }
  }

  private async commitTierListUpdate(
    updated: AnnualTierList,
    successMessage?: string
  ): Promise<void> {
    const previousLists = this._tierLists();
    const exists = previousLists.some(item => item.year === updated.year);
    const optimistic = exists
      ? previousLists.map(item => (item.year === updated.year ? updated : item))
      : [...previousLists, updated].sort((a, b) => b.year - a.year);

    this._tierLists.set(optimistic);
    this._saving.set(true);

    try {
      const persisted = await this._storageService.save(updated);
      this._tierLists.update(lists =>
        lists.map(item => (item.year === persisted.year ? persisted : item))
      );
      if (successMessage) {
        this._notificationService.success(successMessage);
      }
    } catch (err: unknown) {
      console.error('Error saving tier list:', err);
      this._tierLists.set(previousLists);
      this._notificationService.error('Error al guardar los cambios de la Tier List');
    } finally {
      this._saving.set(false);
    }
  }

  private async deleteYearList(year: number): Promise<void> {
    const previousLists = this._tierLists();
    const remaining = previousLists.filter(item => item.year !== year);

    this._saving.set(true);
    try {
      await this._storageService.remove(year);
      if (remaining.length === 0) {
        const fallback = createDefaultTierList(DEFAULT_YEAR);
        this._tierLists.set([fallback]);
        this._selectedYear.set(DEFAULT_YEAR);
      } else {
        this._tierLists.set(remaining);
        this._selectedYear.set(remaining[0].year);
      }
      this._notificationService.success(`Tier List ${year} eliminada`);
    } catch (err: unknown) {
      console.error('Error deleting tier list:', err);
      this._notificationService.error('No se pudo eliminar la Tier List');
    } finally {
      this._saving.set(false);
    }
  }

  private readStoredTheme(): 'dark' | 'light' {
    if (typeof localStorage === 'undefined') return 'dark';
    return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  }

  private readStoredDensity(): CardDensity {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(DENSITY_STORAGE_KEY);
      if (stored === 'poster' || stored === 'full') {
        return stored;
      }
      // 'compact' was removed: migrate it to the full card view.
      if (stored === 'compact') {
        return 'full';
      }
    }
    return this.isMobileViewport() ? 'poster' : 'full';
  }

  private isMobileViewport(): boolean {
    return typeof window !== 'undefined' && window.innerWidth <= 767;
  }

  private applyThemeClasses(isLight: boolean): void {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('light-theme', isLight);
    document.querySelector('.main')?.classList.toggle('light-theme', isLight);
  }
}
