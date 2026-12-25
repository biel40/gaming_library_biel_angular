import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { GameSearchService } from '../../services/game-search/game-search.service';
import { NotificationService } from '../../services/notification/notification.service';
import { Videogame } from '../../services/supabase/supabase.service';
import { AnnualTierList } from './tier-list.models';
import { TierListStorageService } from './tier-list-storage.service';
import { formatTierListAsText } from './tier-list.utils';
import { buildPosterFilename, generateTierListPoster, TierListPoster } from './tier-list-poster.util';

@Component({
  selector: 'app-tier-list-share-sheet',
  templateUrl: './tier-list-share-sheet.component.html',
  styleUrls: ['./tier-list-share-sheet.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule]
})
export class TierListShareSheetComponent {
  private readonly _gameSearch = inject(GameSearchService);
  private readonly _storageService = inject(TierListStorageService);
  private readonly _notificationService = inject(NotificationService);

  public readonly tierList = input.required<AnnualTierList>();
  public readonly gamesById = input.required<ReadonlyMap<string, Videogame>>();
  public readonly isReadOnly = input<boolean>(false);
  public readonly isLightTheme = input<boolean>(false);

  public readonly tierListUpdated = output<AnnualTierList>();
  public readonly dismissed = output<void>();

  private readonly _togglingPublic = signal<boolean>(false);
  private readonly _exportingImage = signal<boolean>(false);
  private readonly _linkMigrationMissing = signal<boolean>(false);

  private readonly _poster = signal<TierListPoster | null>(null);
  private readonly _posterUrl = signal<string | null>(null);
  private readonly _posterFailed = signal<boolean>(false);
  private _posterRequest = 0;
  private _posterTask: Promise<TierListPoster | null> | null = null;

  public readonly togglingPublic = this._togglingPublic.asReadonly();
  public readonly exportingImage = this._exportingImage.asReadonly();
  public readonly linkMigrationMissing = this._linkMigrationMissing.asReadonly();

  public readonly posterUrl = this._posterUrl.asReadonly();
  public readonly posterFailed = this._posterFailed.asReadonly();
  public readonly missingCovers = computed<readonly string[]>(() => this._poster()?.missingCovers ?? []);

  private readonly _posterKey = computed<string>(() => {
    const list = this.tierList();
    const games = this.gamesById();
    return JSON.stringify([
      list.year,
      list.title,
      list.tiers.map(row => [
        row.id,
        row.label,
        row.gameIds.map(id => {
          const game = games.get(id);
          return [id, game?.name, game?.image_url, game?.score, game?.hall_of_fame];
        })
      ])
    ]);
  });

  public readonly isPublic = computed<boolean>(() => Boolean(this.tierList().isPublic));

  public readonly shareUrl = computed<string | null>(() => {
    const id = this.tierList().id;
    if (!id || typeof window === 'undefined') return null;
    return `${window.location.origin}/share/tier-list/${id}`;
  });

  public readonly canNativeShare = computed<boolean>(
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  );

  public constructor() {
    effect(() => {
      this._posterKey();
      untracked(() => this.refreshPoster());
    });

    inject(DestroyRef).onDestroy(() => {
      this._posterRequest++;
      this.replacePoster(null);
    });
  }

  public refreshPoster(): void {
    this._posterTask = this.renderPoster();
  }

  public close(): void {
    this.dismissed.emit();
  }

  public async togglePublicLink(): Promise<void> {
    if (this.isReadOnly() || this._togglingPublic()) return;
    const nextPublic = !this.isPublic();
    await this.updatePublicFlag(nextPublic);
  }

  public async shareOrCopyPublicLink(): Promise<void> {
    let url = this.shareUrl();

    if (!this.isPublic()) {
      if (this.isReadOnly()) {
        this._notificationService.info('El enlace público no está activado para esta Tier List.');
        return;
      }
      const updated = await this.updatePublicFlag(true);
      if (!updated?.id) return;
      url = `${window.location.origin}/share/tier-list/${updated.id}`;
    }

    if (!url) {
      this._notificationService.error('Guarda primero la Tier List en la nube para generar un enlace.');
      return;
    }

    const list = this.tierList();
    if (this.canNativeShare()) {
      try {
        await navigator.share({
          title: list.title,
          text: `Echa un vistazo a mi ${list.title} en Gaming Library`,
          url
        });
        return;
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    await this.copyText(url, 'Enlace público copiado al portapapeles');
  }

  public async copyPublicLinkOnly(): Promise<void> {
    const url = this.shareUrl();
    if (!url || !this.isPublic()) {
      await this.shareOrCopyPublicLink();
      return;
    }
    await this.copyText(url, 'Enlace público copiado al portapapeles');
  }

  public async exportPosterImage(preferNativeShare: boolean): Promise<void> {
    if (this._exportingImage()) return;
    const list = this.tierList();

    this._exportingImage.set(true);
    try {
      const poster = this._poster() ?? (await this._posterTask);
      if (!poster) throw new Error('Poster is not available');
      const { blob } = poster;
      const filename = buildPosterFilename(list);

      if (preferNativeShare && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        const file = new File([blob], filename, { type: 'image/png' });
        const canShareFiles =
          typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

        if (canShareFiles) {
          try {
            await navigator.share({
              title: list.title,
              text: list.title,
              files: [file]
            });
            return;
          } catch (err: unknown) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              return;
            }
          }
        }
      }

      this.triggerDownload(blob, filename);
      this._notificationService.success('Póster PNG descargado');
    } catch (err: unknown) {
      console.error('Error generating tier list image:', err);
      this._notificationService.error('No se pudo generar la imagen PNG');
    } finally {
      this._exportingImage.set(false);
    }
  }

  public async copyFormattedText(): Promise<void> {
    const list = this.tierList();
    let summary = formatTierListAsText(list, this.gamesById());
    const url = this.shareUrl();
    if (this.isPublic() && url) {
      summary = `${summary}\n\n🔗 ${url}`;
    }
    await this.copyText(summary, 'Resumen copiado al portapapeles');
  }

  private async renderPoster(): Promise<TierListPoster | null> {
    const request = ++this._posterRequest;
    this._posterFailed.set(false);
    this.replacePoster(null);
    try {
      const poster = await generateTierListPoster(this.tierList(), this.gamesById(), {
        findCoverUrl: title => this._gameSearch.findExactCoverUrl(title)
      });
      if (request !== this._posterRequest) return null;
      this.replacePoster(poster);
      return poster;
    } catch (err: unknown) {
      if (request !== this._posterRequest) return null;
      console.error('Error rendering tier list poster:', err);
      this._posterFailed.set(true);
      return null;
    }
  }

  private replacePoster(poster: TierListPoster | null): void {
    const previousUrl = this._posterUrl();
    if (previousUrl) URL.revokeObjectURL(previousUrl);
    this._poster.set(poster);
    this._posterUrl.set(poster ? URL.createObjectURL(poster.blob) : null);
  }

  private async updatePublicFlag(isPublic: boolean): Promise<AnnualTierList | null> {
    this._togglingPublic.set(true);
    this._linkMigrationMissing.set(false);
    try {
      const updated = await this._storageService.setPublic(this.tierList(), isPublic);
      this.tierListUpdated.emit(updated);
      this._notificationService.success(
        isPublic
          ? 'Enlace público activado: cualquiera con el enlace puede verla'
          : 'Enlace público desactivado'
      );
      return updated;
    } catch (err: unknown) {
      console.error('Error toggling public tier list:', err);
      const msg =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message ?? '').toLowerCase()
          : '';
      if (msg.includes('is_public') || msg.includes('public_share_requires_supabase')) {
        this._linkMigrationMissing.set(true);
        this._notificationService.error(
          'Ejecuta el script SQL de enlaces públicos en Supabase para activar esta opción.'
        );
      } else {
        this._notificationService.error('No se pudo actualizar el enlace público');
      }
      return null;
    } finally {
      this._togglingPublic.set(false);
    }
  }

  private async copyText(text: string, successMessage: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this._notificationService.success(successMessage);
    } catch {
      this._notificationService.error('No se pudo copiar al portapapeles');
    }
  }

  private triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
