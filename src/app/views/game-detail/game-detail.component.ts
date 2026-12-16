import { Component, OnInit, OnDestroy, signal, computed, WritableSignal } from '@angular/core';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SupabaseService, Videogame, HallOfFameFullError, HALL_OF_FAME_MAX } from '../../services/supabase/supabase.service';
import { NotificationService } from '../../services/notification/notification.service';
import { SpanishDatePipe } from '../../pipes/spanish-date.pipe';

@Component({
  selector: 'app-game-detail',
  templateUrl: './game-detail.component.html',
  styleUrls: ['./game-detail.component.scss'],
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FormsModule,
    SpanishDatePipe
  ]
})
export class GameDetailComponent implements OnInit, OnDestroy {
  private _game = signal<Videogame | null>(null);
  private _loading = signal<boolean>(true);
  private _error = signal<string | null>(null);
  private _score: WritableSignal<number> = signal<number>(0);
  private _review: WritableSignal<string> = signal<string>('');
  private _description: WritableSignal<string> = signal<string>('');
  private _isEditingDescription = signal<boolean>(false);
  private _isEditingReview = signal<boolean>(false);
  private _isReadOnlyUser = signal<boolean>(false);
  private _hoursPlayed: WritableSignal<number> = signal<number>(0);
  readonly currentYear = Number(new Intl.DateTimeFormat('es', {
    year: 'numeric', timeZone: 'Europe/Madrid'
  }).format(new Date()));
  readonly years = Array.from({ length: this.currentYear - 1969 }, (_, i) => this.currentYear - i);
  readonly editYear = signal(this.currentYear);
  readonly hoursMode = signal<'play' | 'correct' | 'allocate'>('play');
  readonly savingHours = signal(false);
  readonly unassignedHours = computed(() => {
    const game = this._game();
    const assigned = Object.values(game?.annualHours ?? {}).reduce((sum, hours) => sum + hours, 0);
    return Math.round(((game?.hours_played ?? 0) - assigned) * 100) / 100;
  });
  private _isEditingHours = signal<boolean>(false);

  // Details editing
  private _isEditingDetails = signal<boolean>(false);
  private _editGenre: WritableSignal<string> = signal<string>('');
  private _editPlatform: WritableSignal<string> = signal<string>('');
  private _editReleaseDate: WritableSignal<string> = signal<string>('');

  // Image editing
  private _isEditingImage = signal<boolean>(false);
  private _editImageUrl: WritableSignal<string> = signal<string>('');
  private _isAdminUser = signal<boolean>(false);
  private _hallOfFameLoading = signal<boolean>(false);

  // Theme
  private _theme = signal<'dark' | 'light'>(
    (localStorage.getItem('gaming-library-theme') as 'dark' | 'light') || 'dark'
  );

  // Computed signals
  readonly game = computed(() => this._game());
  readonly loading = computed(() => this._loading());
  readonly error = computed(() => this._error());
  readonly score = computed(() => this._score());
  readonly review = computed(() => this._review());
  readonly description = computed(() => this._description());
  readonly isEditingDescription = computed(() => this._isEditingDescription());
  readonly isEditingReview = computed(() => this._isEditingReview());
  readonly isReadOnlyUser = computed(() => this._isReadOnlyUser());
  readonly favoriteIcon = computed(() => this._game()?.favorite ? 'star' : 'star_border');
  readonly favoriteTitle = computed(() => this._game()?.favorite ? 'Quitar de favoritos' : 'Añadir a favoritos');
  readonly platinumIcon = computed(() => this._game()?.platinum ? 'emoji_events' : 'emoji_events');
  readonly platinumTitle = computed(() => this._game()?.platinum ? 'Quitar Platino' : 'Marcar como Platino');
  readonly hallOfFameTitle = computed(() =>
    this._game()?.hall_of_fame ? 'Quitar del Hall de la Fama' : 'Añadir al Hall de la Fama'
  );
  readonly hallOfFameLoading = computed(() => this._hallOfFameLoading());
  readonly hoursPlayed = computed(() => this._hoursPlayed());
  readonly isEditingHours = computed(() => this._isEditingHours());
  readonly currentlyPlayingIcon = computed(() => this._game()?.currently_playing ? 'pause' : 'play_arrow');
  readonly currentlyPlayingTitle = computed(() => this._game()?.currently_playing ? 'Dejar de jugar' : 'Jugando actualmente');
  readonly isEditingDetails = computed(() => this._isEditingDetails());
  readonly editGenre = computed(() => this._editGenre());
  readonly editPlatform = computed(() => this._editPlatform());
  readonly editReleaseDate = computed(() => this._editReleaseDate());
  readonly isEditingImage = computed(() => this._isEditingImage());
  readonly editImageUrl = computed(() => this._editImageUrl());
  readonly isAdminUser = computed(() => this._isAdminUser());
  readonly isLightTheme = computed(() => this._theme() === 'light');

  constructor(
    private route: ActivatedRoute,
    private supabaseService: SupabaseService,
    private notificationService: NotificationService
  ) { }

  ngOnInit(): void {
    document.body.classList.toggle('light-theme', this._theme() === 'light');
    document.querySelector('.main')?.classList.toggle('light-theme', this._theme() === 'light');

    // Check if current user is read-only
    this.checkReadOnlyUser();

    // Get the game ID from the route
    this.route.paramMap.subscribe(params => {
      const gameId = params.get('id');
      if (gameId) {
        this.loadGameDetails(gameId);
      } else {
        this._error.set('No se encontró el ID del juego');
        this._loading.set(false);
      }
    });
  }

  ngOnDestroy(): void {
    document.body.classList.remove('light-theme');
    document.querySelector('.main')?.classList.remove('light-theme');
  }

  private async checkReadOnlyUser(): Promise<void> {
    try {
      const isReadOnly = await this.supabaseService.isReadOnlyUser();
      this._isReadOnlyUser.set(isReadOnly);
      this._isAdminUser.set(!isReadOnly);
    } catch (error) {
      console.error('Error checking read-only user status:', error);
      this._isReadOnlyUser.set(false);
      this._isAdminUser.set(false);
    }
  }

  private async loadGameDetails(gameId: string): Promise<void> {
    try {
      const game = await this.supabaseService.getVideogameDetails(gameId);

      this._isEditingHours.set(false);
      if (game && !(await this.supabaseService.isReadOnlyUser())) {
        try {
          const history = await this.supabaseService.getAnnualHours(gameId);
          game.annualHours = history[gameId] ?? {};
        } catch {
          this.notificationService.error('Historial no disponible. Comprueba la migración de horas en Supabase.');
        }
      }
      this._game.set(game);

      if (game) {
        this._score.set(game.score || 0);
        this._review.set(game.review || '');
        this._description.set(game.description || '');
        this._hoursPlayed.set(game.hours_played || 0);
      }

      if (!this._game()) {
        this._error.set('No se encontró el juego');
      }
    } catch (err) {
      this._error.set('Error al cargar los detalles del juego');
      console.error(err);
    } finally {
      this._loading.set(false);
    }
  }

  /**
   * Toggle the favorite status of the current game
  */
  public async toggleFavorite(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar favoritos en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (currentGame) {
      try {
        const newFavorite = await this.supabaseService.toggleFavorite(currentGame);
        this._game.set({ ...currentGame, favorite: newFavorite });
      } catch (err) {
        this.notificationService.error('Error al actualizar favorito');
      }
    }
  }

  /**
   * Add or remove the current game from the Hall of Fame
   */
  public async toggleHallOfFame(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar el Hall de la Fama en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (!currentGame?.id || this._hallOfFameLoading()) return;

    this._hallOfFameLoading.set(true);
    try {
      const updatedGame = await this.supabaseService.toggleHallOfFame(currentGame);
      this._game.set(updatedGame);
      this.notificationService.success(
        updatedGame.hall_of_fame
          ? `"${currentGame.name}" entra en tu Hall de la Fama`
          : `"${currentGame.name}" sale de tu Hall de la Fama`
      );
    } catch (err) {
      if (err instanceof HallOfFameFullError) {
        this.notificationService.error(
          `Tu Hall de la Fama ya tiene ${HALL_OF_FAME_MAX} juegos. Quita uno antes de añadir otro.`
        );
        return;
      }
      console.error(err);
      this.notificationService.error('Error al actualizar el Hall de la Fama');
    } finally {
      this._hallOfFameLoading.set(false);
    }
  }

  /**
   * Update the game score
   */
  public async updateGameScore(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar puntuaciones en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (!currentGame || !currentGame.id) return;

    try {
      await this.supabaseService.updateGameScore(currentGame.id, this._score());
      this.notificationService.success('Puntuación guardada correctamente');
    } catch (err) {
      this._error.set('Error al actualizar la puntuación');
      this.notificationService.error('Error al guardar la puntuación');
      console.error(err);
    }
  }

  /**
   * Update the game review and the score at the same time
  */
  public async updateGameReviewAndScore(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar valoraciones en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (!currentGame || !currentGame.id) return;

    try {
      await this.supabaseService.updateGameReview(currentGame.id, this._review());
      await this.supabaseService.updateGameScore(currentGame.id, this._score());
      this.notificationService.success('Valoración guardada correctamente');

      // Update the local game object
      const updatedGame = { ...currentGame };

      updatedGame.review = this._review();
      updatedGame.score = this._score();
      this._game.set(updatedGame);
    } catch (err) {
      this._error.set('Error al actualizar la reseña');
      this.notificationService.error('Error al guardar la valoración');
      console.error(err);
    }
  }

  /**
   * Remove the game review and score
  */
  public async removeGameReviewAndScore(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para eliminar valoraciones en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (!currentGame || !currentGame.id) return;

    try {
      await this.supabaseService.removeGameReviewAndScore(currentGame.id);
      this.notificationService.success('Valoración eliminada correctamente');

      // Update the local game object with the removed values
      const updatedGame = { ...currentGame };
      updatedGame.review = '';
      updatedGame.score = 0;
      this._game.set(updatedGame);

      // Reset the local signals
      this._review.set('');
      this._score.set(0);
    } catch (err) {
      this._error.set('Error al eliminar la valoración');
      this.notificationService.error('Error al eliminar la valoración');
      console.error(err);
    }
  }


  /**
   * Set the game score from star rating
   * @param score The score to set (1-5)
   */
  public setScore(score: number): void {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar puntuaciones en modo solo lectura');
      return;
    }
    this._score.set(score);
  }

  /**
   * Set the game review text
   * @param review The review text to set
  */
  public setReview(review: string): void {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar reseñas en modo solo lectura');
      return;
    }
    this._review.set(review);
  }

  /**
   * Start editing the review
   */
  public startEditingReview(): void {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar reseñas en modo solo lectura');
      return;
    }
    this._isEditingReview.set(true);
  }

  /**
   * Cancel editing the review
   */
  public cancelEditingReview(): void {
    const currentGame = this._game();
    if (currentGame) {
      this._review.set(currentGame.review || '');
      this._score.set(currentGame.score || 0);
    }
    this._isEditingReview.set(false);
  }

  /**
   * Update the game review and score (for edit mode)
   */
  public async saveReviewChanges(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar valoraciones en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (!currentGame || !currentGame.id) return;

    try {
      await this.supabaseService.updateGameReview(currentGame.id, this._review());
      await this.supabaseService.updateGameScore(currentGame.id, this._score());
      this.notificationService.success('Valoración guardada correctamente');

      // Update the local game object
      const updatedGame = { ...currentGame };
      updatedGame.review = this._review();
      updatedGame.score = this._score();
      this._game.set(updatedGame);

      // Exit editing mode
      this._isEditingReview.set(false);
    } catch (err) {
      this._error.set('Error al actualizar la reseña');
      this.notificationService.error('Error al guardar la valoración');
      console.error(err);
    }
  }

  /**
   * Remove the game review and score (for edit mode)
   */
  public async removeReviewFromEditMode(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para eliminar valoraciones en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (!currentGame || !currentGame.id) return;

    try {
      await this.supabaseService.removeGameReviewAndScore(currentGame.id);
      this.notificationService.success('Valoración eliminada correctamente');

      // Update the local game object
      const updatedGame = { ...currentGame };
      updatedGame.review = '';
      updatedGame.score = 0;
      this._game.set(updatedGame);

      // Reset the local signals and exit editing mode
      this._review.set('');
      this._score.set(0);
      this._isEditingReview.set(false);
    } catch (err) {
      this._error.set('Error al eliminar la valoración');
      this.notificationService.error('Error al eliminar la valoración');
      console.error(err);
    }
  }

  /**
   * Start editing the description
   */
  public startEditingDescription(): void {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar descripciones en modo solo lectura');
      return;
    }
    this._isEditingDescription.set(true);
  }

  /**
   * Cancel editing the description
   */
  public cancelEditingDescription(): void {
    const currentGame = this._game();
    if (currentGame) {
      this._description.set(currentGame.description || '');
    }
    this._isEditingDescription.set(false);
  }

  /**
   * Set the game description text
   * @param description The description text to set
   */
  public setDescription(description: string): void {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar descripciones en modo solo lectura');
      return;
    }
    this._description.set(description);
  }

  /**
   * Update the game description
   */
  public async updateGameDescription(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar descripciones en modo solo lectura');
      return;
    }

    const currentGame = this._game();
    if (!currentGame || !currentGame.id) return;

    try {
      await this.supabaseService.updateGameDescription(currentGame.id, this._description());
      this.notificationService.success('Descripción actualizada correctamente');

      // Update the local game object
      const updatedGame = { ...currentGame };
      updatedGame.description = this._description();
      this._game.set(updatedGame);

      // Exit editing mode
      this._isEditingDescription.set(false);
    } catch (err) {
      this._error.set('Error al actualizar la descripción');
      this.notificationService.error('Error al guardar la descripción');
      console.error(err);
    }
  }

  /**
   * Toggle the platinum status of the current game
  */
  public async togglePlatinum(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar el estado de Platino en modo solo lectura');
      return;
    }

    const currentGame = this._game();

    if (!currentGame || !currentGame.id) return;

    try {
      const updatedGame = await this.supabaseService.togglePlatinum(currentGame.id);

      this._game.set(updatedGame);

      // Show notification
      const message = updatedGame.platinum
        ? `¡${updatedGame.name} marcado como Platineado!`
        : `${updatedGame.name} ya no está Platineado`;
      this.notificationService.success(message);

    } catch (err) {
      this._error.set('Error al actualizar el estado de Platineado');
      this.notificationService.error('Error al actualizar el Platineado');
      console.error(err);
    }
  }

  /**
   * Toggle the currently playing status of the current game
   */
  public async toggleCurrentlyPlaying(): Promise<void> {
    if (this._isReadOnlyUser()) {
      this.notificationService.info('No tienes permisos para modificar juegos en modo solo lectura');
      return;
    }

    const currentGame = this._game();

    if (!currentGame || !currentGame.id) return;

    try {
      const newStatus = !currentGame.currently_playing;
      await this.supabaseService.updateGameCurrentlyPlaying(currentGame.id, newStatus);

      // Update local state
      this._game.set({
        ...currentGame,
        currently_playing: newStatus
      });

      // Show notification
      const message = newStatus
        ? `${currentGame.name} añadido a juegos en progreso`
        : `${currentGame.name} eliminado de juegos en progreso`;
      this.notificationService.success(message);

    } catch (err) {
      console.error('Error toggling currently playing status:', err);
      this.notificationService.error('Error al actualizar el estado del juego');
    }
  }

  /**
   * Start editing the hours played
   */
  public startEditingHours(): void {
    if (this._isReadOnlyUser()) return;
    this.setHoursMode('play', this.currentYear);
    this._isEditingHours.set(true);
  }

  public setHoursMode(mode: 'play' | 'correct' | 'allocate', year = this.editYear()): void {
    this.hoursMode.set(mode);
    this.editYear.set(year);
    const game = this._game();
    this._hoursPlayed.set(mode === 'allocate' ? game?.annualHours?.[year] ?? 0 : game?.hours_played ?? 0);
  }

  /**
   * Cancel editing the hours played
   */
  public cancelEditingHours(): void {
    const currentGame = this._game();
    if (currentGame) {
      this._hoursPlayed.set(currentGame.hours_played || 0);
    }
    this._isEditingHours.set(false);
  }

  /**
   * Save the updated hours played
   */
  public async saveHours(): Promise<void> {
    if (this._isReadOnlyUser()) return;

    const currentGame = this._game();
    const newHours = this._hoursPlayed();

    if (!currentGame?.id || this.savingHours()) return;

    const total = currentGame.hours_played ?? 0;
    const mode = this.hoursMode();
    const year = this.editYear();
    const previous = currentGame.annualHours?.[year] ?? 0;
    if (!Number.isFinite(newHours) || newHours < 0) {
      this.notificationService.error('Introduce un número de horas válido.');
      return;
    }
    if (mode === 'play' && newHours < total) {
      this.notificationService.error('Selecciona «Corregir total» para reducir las horas.');
      return;
    }

    this.savingHours.set(true);
    try {
      const annualHours = await this.supabaseService.updateGameHoursPlayed(currentGame.id, total,
        mode === 'allocate' ? { kind: mode, year, hours: newHours, previous } : { kind: mode, total: newHours }
      );
      if (this._game()?.id !== currentGame.id) return;
      this._game.update(game => ({
        ...game, annualHours, hours_played: mode === 'allocate' ? total : newHours
      }));
      this.notificationService.success('Horas actualizadas correctamente');
      this._isEditingHours.set(false);
    } catch (err) {
      this.notificationService.error(err instanceof Error ? err.message : 'Error al actualizar las horas jugadas');
    } finally {
      this.savingHours.set(false);
    }
  }

  /**
   * Update hours value from input
   */
  public updateHoursValue(value: number): void {
    this._hoursPlayed.set(value);
  }

  private _dateToInputValue(date?: Date): string {
    if (!date) return '';
    return new Date(date).toISOString().split('T')[0];
  }

  public startEditingDetails(): void {
    if (this._isReadOnlyUser()) return;
    const game = this._game();
    this._editGenre.set(game?.genre || '');
    this._editPlatform.set(game?.platform || '');
    this._editReleaseDate.set(this._dateToInputValue(game?.releaseDate));
    this._isEditingDetails.set(true);
  }

  public cancelEditingDetails(): void {
    this._isEditingDetails.set(false);
  }

  public setEditGenre(value: string): void { this._editGenre.set(value); }
  public setEditPlatform(value: string): void { this._editPlatform.set(value); }
  public setEditReleaseDate(value: string): void { this._editReleaseDate.set(value); }

  public async saveDetails(): Promise<void> {
    if (this._isReadOnlyUser()) return;
    const game = this._game();
    if (!game?.id) return;

    const releaseDate = this._editReleaseDate() ? new Date(this._editReleaseDate()) : undefined;

    try {
      await this.supabaseService.updateGameDetails(game.id, {
        genre: this._editGenre(),
        platform: this._editPlatform(),
        releaseDate
      });
      this._game.set({ ...game, genre: this._editGenre(), platform: this._editPlatform(), releaseDate });
      this.notificationService.success('Detalles actualizados correctamente');
      this._isEditingDetails.set(false);
    } catch (err) {
      this.notificationService.error('Error al actualizar los detalles');
      console.error(err);
    }
  }

  public startEditingImage(): void {
    if (!this._isAdminUser()) return;
    this._editImageUrl.set(this._game()?.image_url || '');
    this._isEditingImage.set(true);
  }

  public cancelEditingImage(): void {
    this._isEditingImage.set(false);
  }

  public setEditImageUrl(value: string): void { this._editImageUrl.set(value); }

  public async saveImageUrl(): Promise<void> {
    if (!this._isAdminUser()) return;
    const game = this._game();
    if (!game?.id) return;

    const newUrl = this._editImageUrl().trim();
    if (!newUrl) {
      this.notificationService.error('La URL de la imagen no puede estar vacía');
      return;
    }

    try {
      await this.supabaseService.updateGameImageUrl(game.id, newUrl);
      this._game.set({ ...game, image_url: newUrl });
      this.notificationService.success('Portada actualizada correctamente');
      this._isEditingImage.set(false);
    } catch (err) {
      this.notificationService.error('Error al actualizar la portada');
      console.error(err);
    }
  }

}
