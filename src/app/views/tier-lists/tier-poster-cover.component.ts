import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { Videogame } from '../../services/supabase/supabase.service';
import { getInitials, WIDE_COVER_RATIO } from './tier-list-poster.util';

@Component({
  selector: 'app-tier-poster-cover',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './tier-poster-cover.component.scss',
  template: `
    <span class="cover-initials" aria-hidden="true">{{ initials() }}</span>
    @if (game().image_url) {
    @if (wide()) {
    <img draggable="false" class="cover-background" [src]="game().image_url" alt="">
    }
    <img draggable="false" #cover class="poster-tile-img" [class.wide]="wide()" [src]="game().image_url"
      alt="" loading="lazy" decoding="async" (load)="fitCover(cover)" (error)="cover.hidden = true">
    }
    @if (isGoty()) {
    <span class="poster-goty-pip" title="Juego del año" aria-hidden="true">★</span>
    }
    <span class="poster-tile-caption">
      <span class="poster-tile-title">{{ game().name }}</span>
    </span>
  `
})
export class TierPosterCoverComponent {
  readonly game = input.required<Videogame>();
  readonly isGoty = input(false);
  readonly initials = computed(() => getInitials(this.game().name));
  readonly wide = signal(false);

  fitCover(image: HTMLImageElement): void {
    this.wide.set(image.naturalWidth > image.naturalHeight * WIDE_COVER_RATIO);
  }
}
