import { ChangeDetectionStrategy, Component, computed, inject, model, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { FALLBACK_COVER_URL } from '../../services/game-search/game-search.service';
import { GenreNormalizerService } from '../../services/genre-normalizer/genre-normalizer.service';
import { NotificationService } from '../../services/notification/notification.service';
import { PlatformNormalizerService } from '../../services/platform-normalizer/platform-normalizer.service';
import { SupabaseService, Videogame } from '../../services/supabase/supabase.service';

@Component({
  selector: 'app-manual-game-form',
  templateUrl: './manual-game-form.component.html',
  styleUrls: ['./manual-game-form.component.scss'],
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ManualGameFormComponent {
  private readonly _supabaseService = inject(SupabaseService);
  private readonly _notificationService = inject(NotificationService);

  public readonly name = model('');

  public readonly platform = signal('');
  public readonly genre = signal('');
  public readonly releaseDate = signal('');
  public readonly imageUrl = signal('');
  public readonly description = signal('');
  public readonly saving = signal(false);
  public readonly failedImageUrl = signal<string | null>(null);

  public readonly platformOptions = inject(PlatformNormalizerService).getPlatformOptions();
  public readonly genreOptions = inject(GenreNormalizerService).getGenreOptions();

  public readonly isImageUrlValid = computed(() => {
    const url = this.imageUrl().trim();
    return !url || this.isHttpUrl(url);
  });
  public readonly coverFailed = computed(() => {
    const url = this.imageUrl().trim();
    return !!url && this.failedImageUrl() === url;
  });
  public readonly coverPreview = computed(() => {
    const url = this.imageUrl().trim();
    return url && this.isImageUrlValid() && !this.coverFailed() ? url : FALLBACK_COVER_URL;
  });
  public readonly canSave = computed(() => !!this.name().trim() && this.isImageUrlValid() && !this.saving());

  public onCoverError(): void {
    if (this.coverPreview() !== FALLBACK_COVER_URL) {
      this.failedImageUrl.set(this.coverPreview());
    }
  }

  public async save(): Promise<void> {
    if (!this.canSave()) return;

    this.saving.set(true);
    const game = this.toVideogame();

    try {
      if (await this._supabaseService.isReadOnlyUser()) {
        this._notificationService.error('No tienes permisos para añadir juegos');
        return;
      }

      if (await this.isInLibrary(game.name)) {
        this._notificationService.info(`${game.name} ya está en tu biblioteca`);
        return;
      }

      await this._supabaseService.addVideogame(game);
      this._notificationService.success(`${game.name} se ha añadido a tu biblioteca`);
      this.reset();
    } catch (error: unknown) {
      console.error(error);
      this._notificationService.error(`No se ha podido guardar ${game.name}. Inténtalo de nuevo.`);
    } finally {
      this.saving.set(false);
    }
  }

  private async isInLibrary(name: string): Promise<boolean> {
    const games = await this._supabaseService.getVideogames();
    const target = name.toLocaleLowerCase('es');
    return games.some(game => game.name?.trim().toLocaleLowerCase('es') === target);
  }

  private toVideogame(): Omit<Videogame, 'id'> & { name: string } {
    return {
      name: this.name().trim(),
      description: this.description().trim(),
      image_url: this.imageUrl().trim() || FALLBACK_COVER_URL,
      genre: this.genre().trim(),
      platform: this.platform().trim(),
      releaseDate: this.releaseDate() ? new Date(this.releaseDate()) : undefined
    };
  }

  private isHttpUrl(value: string): boolean {
    try {
      return ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }

  private reset(): void {
    this.name.set('');
    this.platform.set('');
    this.genre.set('');
    this.releaseDate.set('');
    this.imageUrl.set('');
    this.description.set('');
    this.failedImageUrl.set(null);
  }
}
