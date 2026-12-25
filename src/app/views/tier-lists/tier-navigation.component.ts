import { ChangeDetectionStrategy, Component, NgZone, afterRenderEffect, computed, inject, input, signal } from '@angular/core';
import { TierRow } from './tier-list.models';
import { TIER_COLORS } from './tier-list-poster.util';

@Component({
  selector: 'app-tier-navigation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './tier-navigation.component.scss',
  template: `
    <nav aria-label="Juegos por categoría" [style.--columns]="tiers().length">
      <span class="indicator" [style.--position]="activeIndex()"
        [style.--tier-color]="colors[tiers()[activeIndex()].row.id]"></span>
      @for (entry of tiers(); track entry.row.id; let i = $index) {
        @let row = entry.row;
        @let count = entry.games.length;
        <button type="button" [style.--tier-color]="colors[row.id]"
          [attr.aria-current]="i === activeIndex() ? 'location' : null"
          [attr.aria-controls]="'tier-' + row.id" [title]="'Ir a ' + row.label"
          [attr.aria-label]="'Ir a ' + row.id + ' · ' + row.label + ', ' + count + (count === 1 ? ' juego' : ' juegos')"
          (click)="goToTier(i)">
          <span class="letter">{{ row.id }}</span>
          <span class="label">{{ row.label }}</span>
        </button>
      }
    </nav>
  `
})
export class TierNavigationComponent {
  readonly tiers = input.required<readonly { row: TierRow; games: readonly unknown[] }[]>();
  protected readonly colors = TIER_COLORS;
  private readonly selected = signal(0);
  protected readonly activeIndex = computed(() => Math.min(this.selected(), this.tiers().length - 1));
  private readonly zone = inject(NgZone);

  constructor() {
    afterRenderEffect(cleanup => {
      const sections = this.tiers().map(({ row }) => document.getElementById('tier-' + row.id));
      const update = () => {
        if (this.atPageEnd()) {
          // Several short tiers can share the same final scroll position.
          const focused = sections.findIndex(section =>
            section && section === document.activeElement && section.getBoundingClientRect().top >= 80
          );
          const fallback = window.scrollY > 0 ? sections.length - 1 : 0;
          this.selected.set(focused >= 0 ? focused : fallback);
          return;
        }
        let index = 0;
        sections.forEach((section, i) => {
          if (section && section.getBoundingClientRect().top <= 100) index = i;
        });
        this.selected.set(index);
      };
      this.zone.runOutsideAngular(() => {
        const observer = new ResizeObserver(update);
        sections.forEach(section => { if (section) observer.observe(section); });
        window.addEventListener('scroll', update, { passive: true });
        cleanup(() => {
          observer.disconnect();
          window.removeEventListener('scroll', update);
        });
      });
    });
  }

  protected goToTier(index: number): void {
    const section = document.getElementById('tier-' + this.tiers()[index].row.id);
    if (!section) return;
    // Let the indicator follow smooth scrolling, unless we're already at the target.
    if (this.atPageEnd() && section.getBoundingClientRect().top >= 80) {
      this.selected.set(index);
    }
    section.focus({ preventScroll: true });
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'instant' : 'smooth' });
  }

  private atPageEnd(): boolean {
    return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 1;
  }
}
