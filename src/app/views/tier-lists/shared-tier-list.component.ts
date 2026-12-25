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
import { ActivatedRoute, RouterModule } from '@angular/router';
import { GameCardComponent } from '../../components/game-card/game-card.component';
import { GameSearchService } from '../../services/game-search/game-search.service';
import { GenreNormalizerService } from '../../services/genre-normalizer/genre-normalizer.service';
import { NotificationService } from '../../services/notification/notification.service';
import { PublicTierListPayload, SupabaseService, Videogame } from '../../services/supabase/supabase.service';
import { AnnualTierList, CardDensity, TierId, TierRow } from './tier-list.models';
import {
  computeTierListStats,
  findGameTier,
  getTierDefinition,
  normalizeTierRows
} from './tier-list.utils';
import { buildPosterFilename, generateTierListPoster } from './tier-list-poster.util';

const THEME_STORAGE_KEY = 'gaming-library-theme';

@Component({
  selector: 'app-shared-tier-list',
  templateUrl: './shared-tier-list.component.html',
  styleUrls: ['./shared-tier-list.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterModule, GameCardComponent]
})
export class SharedTierListComponent implements OnInit, OnDestroy {
  private readonly _route = inject(ActivatedRoute);
  private readonly _supabaseService = inject(SupabaseService);
  private readonly _gameSearch = inject(GameSearchService);
  private readonly _genreNormalizer = inject(GenreNormalizerService);
  private readonly _notificationService = inject(NotificationService);

  private readonly _loading = signal<boolean>(true);
  private readonly _notFound = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);
  private readonly _exportingImage = signal<boolean>(false);

  private readonly _theme = signal<'dark' | 'light'>(this.readStoredTheme());
  private readonly _cardDensity = signal<CardDensity>(this.isMobileViewport() ? 'poster' : 'full');
  private readonly _telemetryExpanded = signal<boolean>(!this.isMobileViewport());

  private readonly _tierList = signal<AnnualTierList | null>(null);
  private readonly _ownerName = signal<string | null>(null);
  private readonly _ownerAvatar = signal<string | null>(null);
  private readonly _games = signal<Videogame[]>([]);
  private readonly _previewGame = signal<Videogame | null>(null);

  public readonly loading = this._loading.asReadonly();
  public readonly notFound = this._notFound.asReadonly();
  public readonly error = this._error.asReadonly();
  public readonly exportingImage = this._exportingImage.asReadonly();

  public readonly theme = this._theme.asReadonly();
  public readonly isLightTheme = computed(() => this._theme() === 'light');
  public readonly cardDensity = this._cardDensity.asReadonly();
  public readonly isPosterView = computed(() => this._cardDensity() === 'poster');
  public readonly telemetryExpanded = this._telemetryExpanded.asReadonly();

  public readonly tierList = this._tierList.asReadonly();
  public readonly ownerName = this._ownerName.asReadonly();
  public readonly ownerAvatar = this._ownerAvatar.asReadonly();
  public readonly previewGame = this._previewGame.asReadonly();

  public readonly gamesById = computed<ReadonlyMap<string, Videogame>>(() => {
    const map = new Map<string, Videogame>();
    for (const game of this._games()) {
      if (game.id !== undefined && game.id !== null) {
        map.set(String(game.id), game);
      }
    }
    return map;
  });

  public readonly visibleTiers = computed<readonly TierRow[]>(() => {
    const list = this._tierList();
    if (!list) return [];
    return list.tiers.filter(row => this.getGamesForTier(row).length > 0);
  });

  public readonly stats = computed(() =>
    computeTierListStats(this._tierList(), this.gamesById(), genre =>
      this._genreNormalizer.normalizeGenre(genre)
    )
  );

  public readonly gotyGame = computed<Videogame | null>(() => {
    const gotyId = this.stats().gotyGameId;
    if (!gotyId) return null;
    return this.gamesById().get(gotyId) ?? null;
  });

  public readonly previewGameTier = computed<TierId | null>(() => {
    const game = this._previewGame();
    if (!game?.id) return null;
    return findGameTier(this._tierList(), String(game.id));
  });

  public ngOnInit(): void {
    this.applyThemeClasses(this._theme() === 'light');
    void this.loadSharedList();
  }

  public ngOnDestroy(): void {
    this.applyThemeClasses(false);
  }

  @HostListener('document:keydown.escape')
  public onEscapePressed(): void {
    if (this._previewGame()) {
      this.closePreview();
    }
  }

  public getGamesForTier(row: TierRow): Videogame[] {
    const map = this.gamesById();
    const games: Videogame[] = [];
    for (const id of row.gameIds) {
      const game = map.get(id);
      if (game) games.push(game);
    }
    return games;
  }

  public getTierIcon(tierId: TierId): string {
    return getTierDefinition(tierId).icon;
  }

  public getTierSubtitle(tierId: TierId): string {
    return getTierDefinition(tierId).subtitle;
  }

  public setCardDensity(density: CardDensity): void {
    this._cardDensity.set(density);
  }

  public toggleTelemetry(): void {
    this._telemetryExpanded.update(value => !value);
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

  public openPreview(game: Videogame): void {
    this._previewGame.set(game);
  }

  public closePreview(): void {
    this._previewGame.set(null);
  }

  public async downloadPoster(): Promise<void> {
    const list = this._tierList();
    if (!list || this._exportingImage()) return;

    this._exportingImage.set(true);
    try {
      const { blob, missingCovers } = await generateTierListPoster(list, this.gamesById(), {
        findCoverUrl: title => this._gameSearch.findExactCoverUrl(title),
        ownerName: this._ownerName()
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = buildPosterFilename(list);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (missingCovers.length > 0) {
        this._notificationService.info(`Imagen descargada, sin carátula para: ${missingCovers.join(', ')}`);
      } else {
        this._notificationService.success('Imagen descargada');
      }
    } catch (err: unknown) {
      console.error('Error exporting shared tier list poster:', err);
      this._notificationService.error('No se pudo generar la imagen');
    } finally {
      this._exportingImage.set(false);
    }
  }

  private async loadSharedList(): Promise<void> {
    const id = this._route.snapshot.paramMap.get('id')?.trim();
    if (!id) {
      this._notFound.set(true);
      this._loading.set(false);
      return;
    }

    this._loading.set(true);
    this._notFound.set(false);
    this._error.set(null);

    try {
      const payload = await this._supabaseService.getPublicTierList(id);
      if (!payload || !payload.tier_list) {
        this._notFound.set(true);
        return;
      }

      this.applyPayload(payload);
    } catch (err: unknown) {
      console.error('Error loading shared tier list:', err);
      this._error.set('No se pudo cargar esta Tier List compartida.');
    } finally {
      this._loading.set(false);
    }
  }

  private applyPayload(payload: PublicTierListPayload): void {
    const record = payload.tier_list;
    this._tierList.set({
      id: record.id,
      year: Number(record.year),
      title: record.title?.trim() || `Tier List ${record.year}`,
      tiers: normalizeTierRows(record.tiers),
      updatedAt: record.updated_at,
      isPublic: true
    });

    this._ownerName.set(payload.owner?.name?.trim() || null);
    this._ownerAvatar.set(payload.owner?.image_url?.trim() || null);

    const mappedGames: Videogame[] = (payload.games ?? []).map(item => ({
      id: String(item.id),
      name: item.name,
      description: item.description,
      image_url: item.image_url,
      genre: item.genre,
      platform: item.platform,
      releaseDate: item.release_date ? new Date(item.release_date) : undefined,
      score: item.score ?? undefined,
      review: item.review ?? undefined,
      hall_of_fame: Boolean(item.hall_of_fame),
      platinum_target: Boolean(item.platinum_target)
    }));
    this._games.set(mappedGames);
  }

  private readStoredTheme(): 'dark' | 'light' {
    if (typeof localStorage === 'undefined') return 'dark';
    return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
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
