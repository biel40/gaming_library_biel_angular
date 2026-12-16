import { AfterViewInit, Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SupabaseService, Videogame } from '../../services/supabase/supabase.service';
import { NotificationService } from '../../services/notification/notification.service';

export function allocationRows(games: readonly Videogame[], year: number) {
  return games.filter(game => game.id && (game.hours_played ?? 0) > 0).map(game => {
    const total = game.hours_played!;
    const previous = game.annualHours?.[year] ?? 0;
    const otherYears = Object.entries(game.annualHours ?? {}).reduce(
      (sum, [key, hours]) => Number(key) === year ? sum : sum + hours, 0);
    const max = Number((total - otherYears).toFixed(8));
    return { game, id: String(game.id), total, previous, max };
  }).filter(row => row.max > 0 || row.previous > 0)
    .sort((a, b) => (b.max - b.previous) - (a.max - a.previous)
      || (a.game.name ?? '').localeCompare(b.game.name ?? '', 'es'));
}

@Component({
  selector: 'app-annual-hours-editor',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './annual-hours-editor.component.html',
  styleUrl: './annual-hours-editor.component.scss'
})
export class AnnualHoursEditorComponent implements AfterViewInit {
  private readonly service = inject(SupabaseService);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly year = input.required<number>();
  readonly games = input.required<Videogame[]>();
  readonly saved = output<Map<string, Videogame>>();
  readonly dismissed = output<void>();
  readonly search = signal('');
  readonly pendingOnly = signal(false);
  readonly drafts = signal(new Map<string, number | null>());
  readonly errors = signal(new Map<string, string>());
  readonly saving = signal(false);
  readonly processed = signal(0);

  private readonly baseRows = computed(() => allocationRows(this.games(), this.year()));
  readonly rows = computed(() => this.baseRows().map(row => {
    const drafts = this.drafts();
    const value = drafts.has(row.id) ? drafts.get(row.id)! : row.previous;
    const invalid = value === null || !Number.isFinite(value) || value < 0 || value > row.max;
    return { ...row, value, invalid, changed: value !== row.previous };
  }));

  readonly visible = computed(() => {
    const query = this.search().trim().toLowerCase();
    return this.rows().filter(row => (!this.pendingOnly() || row.max > row.previous)
      && [row.game.name, row.game.platform].some(text => (text ?? '').toLowerCase().includes(query)));
  });
  readonly changes = computed(() => this.rows().filter(row => row.changed));
  readonly invalid = computed(() => this.changes().some(row => row.invalid));
  readonly fillable = computed(() => this.visible().filter(row => !row.changed && row.max > row.previous));

  ngAfterViewInit(): void {
    this.dialog().nativeElement.showModal();
  }

  close(): void {
    if (this.saving() || (this.changes().length && !confirm('¿Descartar los cambios sin guardar?'))) return;
    this.dialog().nativeElement.close();
    this.dismissed.emit();
  }

  onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.close();
    }
  }

  edit(id: string, value: number | null): void {
    this.drafts.update(current => new Map(current).set(id, value));
    const errors = new Map(this.errors());
    errors.delete(id);
    this.errors.set(errors);
  }

  fillVisible(): void {
    const drafts = new Map(this.drafts());
    for (const row of this.fillable()) drafts.set(row.id, row.max);
    this.drafts.set(drafts);
  }

  async save(): Promise<void> {
    const changes = this.changes();
    if (!changes.length || this.invalid() || this.saving()) return;
    this.saving.set(true);
    this.processed.set(0);
    const updated = new Map<string, Videogame>();
    const errors = new Map<string, string>();
    const pending = new Map<string, number | null>();
    const year = this.year();
    // Limitar las peticiones simultáneas al guardar bibliotecas grandes.
    for (let i = 0; i < changes.length; i += 4) {
      await Promise.all(changes.slice(i, i + 4).map(async row => {
        try {
          const annualHours = await this.service.updateGameHoursPlayed(row.id, row.total, {
            kind: 'allocate', year, hours: row.value!, previous: row.previous
          });
          updated.set(row.id, { ...row.game, annualHours });
        } catch (error) {
          pending.set(row.id, row.value);
          errors.set(row.id, error instanceof Error ? error.message : 'Error al guardar');
        }
        this.processed.update(count => count + 1);
      }));
    }
    this.saved.emit(updated);
    this.drafts.set(pending);
    this.errors.set(errors);
    this.saving.set(false);
    if (errors.size) {
      this.search.set('');
      this.pendingOnly.set(false);
      this.notifications.error(`Guardados: ${updated.size}. Pendientes: ${errors.size}.`);
    } else {
      this.notifications.success(`Horas de ${year} actualizadas en ${updated.size} juegos.`);
      this.close();
    }
  }
}
