import { Injectable, signal, computed, EventEmitter } from '@angular/core'
import {
  AuthChangeEvent,
  AuthSession,
  createClient,
  Session,
  SupabaseClient,
  User,
} from '@supabase/supabase-js';

import { environment } from '../../environments/environment';

export interface Profile {
  id?: string
  name?: string
  description?: string
  image_url?: string
  updated_at?: Date
}

export type AnnualHours = Record<number, number>;
export type PlaytimeChange =
  | { kind: 'play' | 'correct'; total: number }
  | { kind: 'allocate'; year: number; hours: number; previous: number };

export interface Videogame {
  annualHours?: AnnualHours
  id?: string
  name?: string
  description?: string
  image_url?: string
  genre?: string
  releaseDate?: Date
  platform?: string
  favorite?: boolean
  score?: number
  review?: string
  platinum?: boolean
  platinum_date?: Date
  platinum_target?: boolean
  currently_playing?: boolean
  hours_played?: number
  hall_of_fame?: boolean
  hall_of_fame_date?: Date
}

export const HALL_OF_FAME_MAX = 6;

export class HallOfFameFullError extends Error {
  constructor() {
    super(`El Hall de la Fama ya tiene ${HALL_OF_FAME_MAX} juegos`);
    this.name = 'HallOfFameFullError';
  }
}

export interface EdgeFunctionResponse<T> {
  data: T | null
  error: Error | null
}

export interface AnnualTierListRecord {
  readonly id?: string
  readonly year: number
  readonly title: string
  readonly tiers: unknown
  readonly updated_at?: string
  readonly is_public?: boolean
}

export interface PublicTierListPayload {
  readonly tier_list: AnnualTierListRecord
  readonly owner: {
    readonly name?: string | null
    readonly image_url?: string | null
  }
  readonly games: ReadonlyArray<{
    readonly id: string
    readonly name?: string
    readonly description?: string
    readonly image_url?: string
    readonly genre?: string
    readonly platform?: string
    readonly release_date?: string | null
    readonly score?: number | null
    readonly review?: string | null
    readonly hall_of_fame?: boolean
    readonly platinum_target?: boolean
  }>
}

@Injectable({
  providedIn: 'root',
})
export class SupabaseService {

  private _supabaseClient: SupabaseClient;
  private _session = signal<AuthSession | null | undefined>(undefined);
  private _videogames = signal<Videogame[]>([]);
  private _favorites = signal<string[]>([]);

  private static readonly CACHE_KEY = 'videogames-cache';
  private static readonly CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
  private _cacheTimestamp: number | null = null;
  private _cachedReadOnly: boolean | null = null;
  private _favoritesLoaded = false;

  // Event emitter for favorite changes
  public favoriteChanged = new EventEmitter<Videogame>();
  public hallOfFameChanged = new EventEmitter<Videogame>();

  constructor() {
    if (!environment.supabaseUrl || !environment.supabaseKey) {
      throw new Error('Las variables de entorno de Supabase no están configuradas correctamente');
    }

    this._supabaseClient = createClient(environment.supabaseUrl, environment.supabaseKey);

    this._supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        this._session.set(null);
        this._favorites.set([]);
        this._favoritesLoaded = false;
        this._cachedReadOnly = null;
      } else if (session) {
        this._session.set(session);
      }
    });
  }

  // Session management
  public async getSession(): Promise<AuthSession | null> {
    if (this._session() === undefined) {
      try {
        const { data, error } = await this._supabaseClient.auth.getSession();
        
        if (error) {
          console.warn('Session error, clearing invalid session:', error.message);
          await this._supabaseClient.auth.signOut();
          this._session.set(null);
          return null;
        }
        
        this._session.set(data.session);
      } catch (error) {
        console.error('Error getting session:', error);
        this._session.set(null);
        return null;
      }
    }

    return this._session() ?? null;
  }

  public async invokeFunction<T>(functionName: string, body: Record<string, unknown>): Promise<EdgeFunctionResponse<T>> {
    return await this._supabaseClient.functions.invoke<T>(functionName, { body });
  }

  /**
   * Check if the current user is read-only (not the admin user)
   * @returns boolean - true if current user is NOT the admin (biel40aws@gmail.com)
  */
  public async isReadOnlyUser(): Promise<boolean> {
    if (this._cachedReadOnly !== null) return this._cachedReadOnly;
    const session = await this.getSession();
    this._cachedReadOnly = session?.user?.email !== 'biel40aws@gmail.com';
    return this._cachedReadOnly;
  }

  public async isAdminUser(): Promise<boolean> {
    return !(await this.isReadOnlyUser());
  }

  public profile(user: User) {
    return this._supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single()
  }

  public async getProfileInfo(userId: string) {
    try {
      let profileInfo: any = this._supabaseClient
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      return profileInfo;
    } catch (error) {
      console.error(error);
      return error;
    }
  }

  public authChanges(callback: (event: AuthChangeEvent, session: Session | null) => void) {
    return this._supabaseClient.auth.onAuthStateChange(callback)
  }

  public signIn(email: string, password: string) {
    this._session.set(undefined);
    return this._supabaseClient.auth.signInWithPassword({
      email: email,
      password: password,
    });
  }

  public async signInWithGoogle(): Promise<void> {
    const { error } = await this._supabaseClient.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/dashboard`
      }
    });
    if (error) throw error;
  }

  public async signInAsGuest(): Promise<void> {
    if (!environment.allowGuestAccess || !environment.guestEmail || !environment.guestPassword) {
      throw new Error('El acceso de invitado no está disponible');
    }
    this._session.set(undefined);
    const { error } = await this._supabaseClient.auth.signInWithPassword({
      email: environment.guestEmail,
      password: environment.guestPassword
    });
    if (error) throw error;
  }

  /**
   * Signs out the current user and clears the session
   */
  public async signOut(): Promise<void> {
    this._session.set(null);
    this._videogames.set([]);
    this._favorites.set([]);
    this._favoritesLoaded = false;
    this._cachedReadOnly = null;
    this.invalidateCache();
    await this._supabaseClient.auth.signOut();
  }

  // Had to fix this manually to work
  public async updateProfile(profile: Profile) {

    const update = {
      ...profile,
      updated_at: new Date(),
    }

    return await this._supabaseClient
      .from('profiles')
      .upsert(update)
      .select()
  }

  public async updateProfileStats(profile: Profile) {
    const update = {
      ...profile,
      updated_at: new Date(),
    }

    return await this._supabaseClient
      .from('profiles')
      .upsert(update)
      .select(`current_hp, total_hp, attack, defense, special_attack, special_defense, speed, current_experience`)
  }


  public async signUp(email: string, password: string) {
    const result = await this._supabaseClient.auth.signUp({
      email: email,
      password: password,
    });
    if (result.data.session) {
      this._session.set(result.data.session);
    }
    return result;
  }

  public async insertProfile(profile: Profile) {
    // Create a new object to avoid modifying the original profile
    const profileData = {
      ...profile,
      updated_at: new Date()
    };

    return await this._supabaseClient
      .from('profiles')
      .insert(profileData)
      .select();
  }

  public async upsertProfile(profile: Profile) {
    return await this._supabaseClient
      .from('profiles')
      .upsert(profile)
      .select();
  }

  // Videogame Service functions

  /**
   * Delete multiple videogames by their IDs
   * @param ids Array of videogame IDs to delete
   */
  public async deleteVideogames(ids: string[]): Promise<void> {
    if (!ids.length) return;

    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .delete()
      .eq('user_id', session.user.id)
      .in('game_id', ids);

    if (error) throw error;

    const currentGames = this._videogames();
    if (currentGames.length > 0) {
      this._videogames.set(currentGames.filter(game => !ids.includes(game.id || '')));
    }
    this.invalidateCache();
  }
  public async getVideogames(forceRefresh = false): Promise<Videogame[]> {
    await this.loadFavorites();
    if (!forceRefresh) {
      const cached = this._getFromCache();
      if (cached) {
        this._videogames.set(cached);
        return cached;
      }
    }

    const session = await this.getSession();
    if (!session) {
      this._videogames.set([]);
      return [];
    }

    const effectiveUserId = await this._getEffectiveUserId(session);
    const { data, error } = await this._supabaseClient
      .from('user_game_library')
      .select(this.LIBRARY_SELECT)
      .eq('user_id', effectiveUserId);

    if (error) throw error;
    if (!data) {
      this._videogames.set([]);
      return [];
    }

    const videogames = data.map(item => this._mapLibraryEntry(item));
    this._videogames.set(videogames);
    this._saveToCache(videogames);
    return videogames;
  }

  public invalidateCache(): void {
    this._cacheTimestamp = null;
    try {
      sessionStorage.removeItem(SupabaseService.CACHE_KEY);
    } catch {}
  }

  /**
   * Syncs the local signal after an update to ensure the UI reflects the latest data
   * @param gameId 
   * @param changes 
   */
  private _syncAfterUpdate(gameId: string, changes: Partial<Videogame>): void {
    const currentGames = this._videogames();
    if (currentGames.length > 0) {
      const updatedGames = currentGames.map(game =>
        game.id === gameId ? { ...game, ...changes } : game
      );
      this._videogames.set(updatedGames);
    }
    this.invalidateCache();
  }

  private _saveToCache(games: Videogame[]): void {
    this._cacheTimestamp = Date.now();
    try {
      sessionStorage.setItem(SupabaseService.CACHE_KEY, JSON.stringify({
        timestamp: this._cacheTimestamp,
        data: games
      }));
    } catch {}
  }

  private _getFromCache(): Videogame[] | null {
    if (this._cacheTimestamp && (Date.now() - this._cacheTimestamp < SupabaseService.CACHE_TTL_MS)) {
      const current = this._videogames();
      if (current.length > 0) return current;
    }

    try {
      const raw = sessionStorage.getItem(SupabaseService.CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (Date.now() - parsed.timestamp > SupabaseService.CACHE_TTL_MS) {
        sessionStorage.removeItem(SupabaseService.CACHE_KEY);
        return null;
      }
      const games: Videogame[] = parsed.data.map((item: any) => ({
        ...item,
        releaseDate: item.releaseDate ? new Date(item.releaseDate) : undefined,
        hall_of_fame_date: item.hall_of_fame_date ? new Date(item.hall_of_fame_date) : undefined,
        favorite: this.isFavorite(item.id)
      }));
      this._cacheTimestamp = parsed.timestamp;
      return games;
    } catch {
      return null;
    }
  }

  public async getVideogameDetails(id: string): Promise<Videogame | null> {
    await this.loadFavorites();
    const session = await this.getSession();
    if (!session) return null;

    const effectiveUserId = await this._getEffectiveUserId(session);
    const { data, error } = await this._supabaseClient
      .from('user_game_library')
      .select(this.LIBRARY_SELECT)
      .eq('user_id', effectiveUserId)
      .eq('game_id', id)
      .single();

    if (error && error.code !== 'PGRST116') throw error;
    if (!data) return null;

    return this._mapLibraryEntry(data);
  }

  /**
   * Update the score for a specific game
   * @param gameId The ID of the game to update
   * @param score The new score value (0-10)
   */
  public async updateGameScore(gameId: string, score: number): Promise<void> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({ score })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { score });
  }

  /**
   * Update the review for a specific game
   * @param gameId The ID of the game to update
   * @param review The new review text
   */
  public async updateGameReview(gameId: string, review: string): Promise<void> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({ review })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { review });
  }

  /**
   * Update the description for a specific game
   * @param gameId The ID of the game to update
   * @param description The new description text
   */
  public async updateGameDescription(gameId: string, description: string): Promise<void> {
    const { error } = await this._supabaseClient
      .from('videogames')
      .update({ description })
      .eq('id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { description });
  }

  /**
   * Update the genre, platform and release date for a specific game
   * @param gameId The ID of the game to update
   * @param details Object with the fields to update
   */
  public async updateGameDetails(gameId: string, details: { genre?: string; platform?: string; releaseDate?: Date }): Promise<void> {
    const updateData: Record<string, unknown> = {};
    if (details.genre !== undefined) updateData['genre'] = details.genre;
    if (details.platform !== undefined) updateData['platform'] = details.platform;
    if (details.releaseDate !== undefined) updateData['release_date'] = details.releaseDate;

    const { error } = await this._supabaseClient
      .from('videogames')
      .update(updateData)
      .eq('id', gameId);

    if (error) throw error;

    const syncChanges: Partial<Videogame> = {};
    if (details.genre !== undefined) syncChanges.genre = details.genre;
    if (details.platform !== undefined) syncChanges.platform = details.platform;
    if (details.releaseDate !== undefined) syncChanges.releaseDate = details.releaseDate;
    this._syncAfterUpdate(gameId, syncChanges);
  }

  /**
   * Update the cover image URL for a specific game
   * @param gameId The ID of the game to update
   * @param imageUrl The new image URL
   */
  public async updateGameImageUrl(gameId: string, imageUrl: string): Promise<void> {
    const { error } = await this._supabaseClient
      .from('videogames')
      .update({ image_url: imageUrl })
      .eq('id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { image_url: imageUrl });
  }

  /**
   * Fetch the Zombies games catalog (shared, global table).
   * Mirrors the `videogames` catalog: read by any authenticated user.
   */
  public async getZombiesGames(): Promise<any[]> {
    const { data, error } = await this._supabaseClient
      .from('zombies_games')
      .select('*');

    if (error) throw error;

    return data ?? [];
  }

  /**
   * Fetch the full Zombies map catalog (shared, global table).
   * Mirrors the `videogames` catalog: read by any authenticated user.
   */
  public async getZombiesMaps(): Promise<any[]> {
    const { data, error } = await this._supabaseClient
      .from('zombies_maps')
      .select('*');

    if (error) throw error;

    return data ?? [];
  }

  /**
   * Update the image of a Zombies map. Admin-only (enforced by RLS).
   * Behaves like `updateGameImageUrl` for the videogames catalog.
   * @param mapId The Zombies map identifier
   * @param imageUrl The new image URL
   * @param imagePosition Optional CSS object-position value
   */
  public async updateZombiesMapImage(
    mapId: string,
    imageUrl: string,
    imagePosition: string = 'center'
  ): Promise<void> {
    const { error } = await this._supabaseClient
      .from('zombies_maps')
      .update({
        image_url: imageUrl,
        image_position: imagePosition,
        updated_at: new Date(),
      })
      .eq('id', mapId);

    if (error) throw error;
  }

  /**
   * Fetch the Zombies guide progress rows for the effective user.
   * Read-only users see the admin's progress, mirroring the videogames library.
   */
  public async getZombiesMapProgress(): Promise<any[]> {
    const session = await this.getSession();
    if (!session) return [];

    const effectiveUserId = await this._getEffectiveUserId(session);
    const { data, error } = await this._supabaseClient
      .from('zombies_map_progress')
      .select('map_id, completed_step_ids, content_version, updated_at')
      .eq('user_id', effectiveUserId);

    if (error) throw error;

    return data ?? [];
  }

  /**
   * Create or update the current user's progress for a Zombies map.
   * @param mapId The Zombies map identifier
   * @param completedStepIds The ids of the completed steps
   * @param contentVersion The guide content version
   */
  public async upsertZombiesMapProgress(
    mapId: string,
    completedStepIds: string[],
    contentVersion: number
  ): Promise<void> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('zombies_map_progress')
      .upsert(
        {
          user_id: session.user.id,
          map_id: mapId,
          completed_step_ids: completedStepIds,
          content_version: contentVersion,
          updated_at: new Date(),
        },
        { onConflict: 'user_id,map_id' }
      );

    if (error) throw error;
  }

  /**
   * Remove the current user's progress for a Zombies map.
   * @param mapId The Zombies map identifier
   */
  public async deleteZombiesMapProgress(mapId: string): Promise<void> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('zombies_map_progress')
      .delete()
      .eq('user_id', session.user.id)
      .eq('map_id', mapId);

    if (error) throw error;
  }

  /**
   * Remove the review and score for a specific game
   * @param gameId The ID of the game to update
   */
  public async removeGameReviewAndScore(gameId: string): Promise<void> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({ review: null, score: null })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { review: '', score: 0 });
  }

  /**
   * Update the currently playing status for a specific game
   * @param gameId The ID of the game to update
   * @param currentlyPlaying The new currently playing status
   */
  public async updateGameCurrentlyPlaying(gameId: string, currentlyPlaying: boolean): Promise<void> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({ currently_playing: currentlyPlaying })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { currently_playing: currentlyPlaying });
  }

  public async getAnnualHours(gameId?: string): Promise<Record<string, AnnualHours>> {
    const { data, error } = await this._supabaseClient.rpc('playtime_by_year', { p_game: gameId ?? null });
    if (error) throw error;
    return data ?? {};
  }

  public async updateGameHoursPlayed(
    gameId: string, previousTotal: number, change: PlaytimeChange
  ): Promise<AnnualHours> {
    const allocation = change.kind === 'allocate';
    const { data, error } = await this._supabaseClient.rpc('save_playtime', {
      p_game: String(gameId),
      p_kind: change.kind,
      p_hours: allocation ? change.hours : change.total,
      p_expected_total: previousTotal,
      p_year: allocation ? change.year : null,
      p_expected_year: allocation ? change.previous : null
    });

    if (error) {
      switch (error.message) {
        case 'stale_playtime': throw new Error('Las horas han cambiado. Recarga la página antes de editar.');
        case 'playtime_exceeds_total': throw new Error('Las horas por año superan el total. Ajusta primero el reparto anual.');
        case 'playtime_precision': throw new Error('La base de datos no admite esa precisión de horas.');
        default: throw new Error('No se pudieron guardar las horas. Comprueba la conexión y la migración del historial.');
      }
    }
    this._syncAfterUpdate(gameId, {
      hours_played: allocation ? previousTotal : change.total, annualHours: data
    });
    return data;
  }

  /**
   * Get all games that are currently being played
   * @returns Promise<Videogame[]> - Array of games currently being played
   */
  public async getCurrentlyPlayingGames(): Promise<Videogame[]> {
    await this.loadFavorites();
    const session = await this.getSession();
    if (!session) return [];

    const effectiveUserId = await this._getEffectiveUserId(session);
    const { data, error } = await this._supabaseClient
      .from('user_game_library')
      .select(this.LIBRARY_SELECT)
      .eq('user_id', effectiveUserId)
      .eq('currently_playing', true)
      .order('hours_played', { ascending: false });

    if (error) throw error;
    if (!data) return [];

    return data.map(item => this._mapLibraryEntry(item));
  }

  /**
   * Set a game as platinum target (only one game can be target at a time)
   * @param gameId The ID of the game to set as platinum target
   * @returns Promise<Videogame> - the updated game
   */
  public async setPlatinumTarget(gameId: string): Promise<Videogame> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error: clearError } = await this._supabaseClient
      .from('user_game_library')
      .update({ platinum_target: false })
      .eq('user_id', session.user.id)
      .neq('game_id', gameId);

    if (clearError) throw clearError;

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({ platinum_target: true })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    const currentGames = this._videogames();
    if (currentGames.length > 0) {
      this._videogames.set(currentGames.map(game => ({
        ...game,
        platinum_target: game.id === gameId
      })));
    }
    this.invalidateCache();

    return this._getUpdatedGame(gameId);
  }

  /**
   * Returns the updated game from the local signal, falling back to the database
   * when the library has not been loaded (e.g. the page was opened directly)
   */
  private async _getUpdatedGame(gameId: string): Promise<Videogame> {
    const localGame = this._videogames().find(g => g.id === gameId);
    if (localGame) return localGame;

    const remoteGame = await this.getVideogameDetails(gameId);
    if (!remoteGame) throw new Error('Juego no encontrado');
    return remoteGame;
  }

  /**
   * Remove platinum target from a game
   * @param gameId The ID of the game to remove as platinum target
   * @returns Promise<Videogame> - the updated game
   */
  public async removePlatinumTarget(gameId: string): Promise<Videogame> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({ platinum_target: false })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { platinum_target: false });

    return this._getUpdatedGame(gameId);
  }

  /**
   * Get the current platinum target game
   * @returns Promise<Videogame | null> - the current target game or null if none
   */
  public async getCurrentPlatinumTarget(): Promise<Videogame | null> {
    await this.loadFavorites();
    const session = await this.getSession();
    if (!session) return null;

    const effectiveUserId = await this._getEffectiveUserId(session);
    const { data, error } = await this._supabaseClient
      .from('user_game_library')
      .select(this.LIBRARY_SELECT)
      .eq('user_id', effectiveUserId)
      .eq('platinum_target', true)
      .single();

    if (error && error.code !== 'PGRST116') throw error;
    if (!data) return null;

    return this._mapLibraryEntry(data);
  }

  /**
   * Add or remove a game from the Hall of Fame (max HALL_OF_FAME_MAX games)
   * @param game The game to toggle
   * @returns Promise<Videogame> - the updated game
   * @throws HallOfFameFullError when adding a game to a full Hall of Fame
   */
  public async toggleHallOfFame(game: Videogame): Promise<Videogame> {
    if (!game.id) throw new Error('Juego no encontrado');

    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const joining = !game.hall_of_fame;
    if (joining && await this._getHallOfFameCount(session.user.id) >= HALL_OF_FAME_MAX) {
      throw new HallOfFameFullError();
    }

    const hallOfFameDate = joining ? new Date() : undefined;
    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({
        hall_of_fame: joining,
        hall_of_fame_date: hallOfFameDate?.toISOString() ?? null
      })
      .eq('user_id', session.user.id)
      .eq('game_id', game.id);

    if (error) {
      throw error.message?.includes('HALL_OF_FAME_FULL') ? new HallOfFameFullError() : error;
    }

    const changes: Partial<Videogame> = { hall_of_fame: joining, hall_of_fame_date: hallOfFameDate };
    this._syncAfterUpdate(game.id, changes);

    const updatedGame = { ...game, ...changes };
    this.hallOfFameChanged.emit(updatedGame);
    return updatedGame;
  }

  private async _getHallOfFameCount(userId: string): Promise<number> {
    const { count, error } = await this._supabaseClient
      .from('user_game_library')
      .select('game_id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('hall_of_fame', true);

    if (error) throw error;
    return count ?? 0;
  }

  public async loadFavorites(): Promise<void> {
    if (this._favoritesLoaded) return;

    const session = await this.getSession();
    if (!session) {
      this._favorites.set([]);
      return;
    }

    const { data, error } = await this._supabaseClient
      .from('user_favorites')
      .select('game_id');

    if (error) {
      console.error('Error loading favorites:', error);
      this._favorites.set([]);
      return;
    }

    this._favorites.set(data?.map(row => String(row.game_id)) ?? []);
    this._favoritesLoaded = true;
  }

  public isFavorite(gameId: string): boolean {
    return this._favorites().includes(String(gameId));
  }

  public async toggleFavorite(game: Videogame): Promise<boolean> {
    if (!game.id) return false;

    const session = await this.getSession();
    if (!session) return false;

    const isFav = this.isFavorite(game.id);

    if (isFav) {
      const { error } = await this._supabaseClient
        .from('user_favorites')
        .delete()
        .eq('user_id', session.user.id)
        .eq('game_id', game.id);

      if (error) throw error;

      game.favorite = false;
      this._favorites.update(favs => favs.filter(id => id !== String(game.id)));
    } else {
      const { error } = await this._supabaseClient
        .from('user_favorites')
        .insert({ user_id: session.user.id, game_id: game.id });

      if (error) throw error;

      game.favorite = true;
      this._favorites.update(favs => [...favs, String(game.id)]);
    }

    this.favoriteChanged.emit(game);
    this._updateGameInVideogamesSignal(game);

    return game.favorite ?? false;
  }

  /**
   * Updates a game in the videogames signal when its properties change
   * @param updatedGame The game with updated properties
   */
  private _updateGameInVideogamesSignal(updatedGame: Videogame): void {
    if (!updatedGame.id) return;

    const currentGames = this._videogames();
    const updatedGames = currentGames.map(game => {
      if (game.id === updatedGame.id) {
        return { ...game, favorite: updatedGame.favorite };
      }
      return game;
    });

    this._videogames.set(updatedGames);
  }

  private readonly LIBRARY_SELECT = `score, review, platinum, platinum_date, platinum_target, currently_playing, hours_played, hall_of_fame, hall_of_fame_date, videogames ( id, name, description, image_url, genre, release_date, platform )`;

  private async _getEffectiveUserId(session: AuthSession): Promise<string> {
    const isReadOnly = await this.isReadOnlyUser();
    return isReadOnly ? environment.adminUserId : session.user.id;
  }

  private _mapLibraryEntry(item: any): Videogame {
    const game = item.videogames;
    return {
      id: game.id,
      name: game.name,
      description: game.description,
      image_url: game.image_url,
      genre: game.genre,
      releaseDate: game.release_date ? new Date(game.release_date) : undefined,
      platform: game.platform,
      score: item.score,
      review: item.review,
      platinum: item.platinum || false,
      platinum_date: item.platinum_date ? new Date(item.platinum_date) : undefined,
      platinum_target: item.platinum_target || false,
      currently_playing: item.currently_playing || false,
      hours_played: item.hours_played || 0,
      hall_of_fame: item.hall_of_fame || false,
      hall_of_fame_date: item.hall_of_fame_date ? new Date(item.hall_of_fame_date) : undefined,
      favorite: this.isFavorite(String(game.id))
    };
  }

  public async addVideogame(game: Omit<Videogame, 'id'>): Promise<Videogame> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const description = game.description && game.description.trim() !== ''
      ? game.description
      : this.getPlaceholderDescription(game.name || '');

    const { data: catalogGame, error: catalogError } = await this._supabaseClient
      .from('videogames')
      .insert({
        name: game.name,
        description: description,
        genre: game.genre,
        platform: game.platform,
        image_url: game.image_url,
        release_date: game.releaseDate
      })
      .select()
      .single();

    if (catalogError) throw catalogError;

    const { error: libraryError } = await this._supabaseClient
      .from('user_game_library')
      .insert({ user_id: session.user.id, game_id: catalogGame.id });

    if (libraryError) throw libraryError;

    this.invalidateCache();
    return {
      id: catalogGame.id,
      name: catalogGame.name,
      description: catalogGame.description,
      genre: catalogGame.genre,
      platform: catalogGame.platform,
      image_url: catalogGame.image_url,
      releaseDate: new Date(catalogGame.release_date),
      favorite: false,
      platinum: false,
      platinum_target: false,
      currently_playing: false,
      hours_played: 0,
      hall_of_fame: false
    };
  }

  /**
   * Genera una descripción placeholder variada basada en el nombre del juego
   * @param gameName El nombre del juego
   * @returns Una descripción placeholder
   */
  private getPlaceholderDescription(gameName: string): string {
    const placeholders = [
      'Este juego forma parte de tu biblioteca personal. Añade una valoración y comparte tu experiencia con otros jugadores.',
      'Un título fascinante que espera ser descubierto. Explora mundos increíbles y vive aventuras épicas.',
      'Una experiencia única de juego que te mantendrá entretenido durante horas. ¡Sumérgete en esta aventura!',
      'Descubre nuevas mecánicas de juego y disfruta de una experiencia inmersiva llena de sorpresas.',
      'Un juego que combina diversión y desafío. Perfecto para relajarse o ponerse a prueba.',
      'Una obra maestra del entretenimiento interactivo. Cada partida es una nueva oportunidad de diversión.',
      'Explora, conquista y disfruta de este increíble título. Una experiencia de juego que no olvidarás.',
      'Un videojuego que destaca por su jugabilidad única y su capacidad de mantenerte enganchado.'
    ];

    // Usar el nombre del juego para generar un índice consistente
    const index = gameName.length % placeholders.length;
    return placeholders[index];
  }

  /**
   * Check if a game already exists in the user's library by name
   * @param gameName The name of the game to check
   * @returns Promise<boolean> - true if the game exists, false otherwise
   */
  public async gameExistsInLibrary(gameName: string): Promise<boolean> {
    const session = await this.getSession();
    if (!session) return false;

    const { data: catalogGame } = await this._supabaseClient
      .from('videogames')
      .select('id')
      .eq('name', gameName)
      .maybeSingle();

    if (!catalogGame) return false;

    const { data: libEntry } = await this._supabaseClient
      .from('user_game_library')
      .select('id')
      .eq('user_id', session.user.id)
      .eq('game_id', catalogGame.id)
      .maybeSingle();

    return !!libEntry;
  }

  /*
    Public method to manually reset password for a given user email
  */
  public async resetPassword(email: string) {
    // Use window.location.origin to get the current domain (works for both local and production)
    const redirectUrl = `${window.location.origin}/reset-password`;
    return await this._supabaseClient.auth.resetPasswordForEmail(email, {
      redirectTo: redirectUrl
    });
  }

  /*
    Public method to update the user's password with a new one
    This is used after the user clicks the reset password link in their email
  */
  public async updatePassword(newPassword: string) {
    return await this._supabaseClient.auth.updateUser({
      password: newPassword
    });
  }

  /**
   * Toggle the platinum status of a game
   * @param gameId The ID of the game to toggle platinum status
   * @returns Promise<Videogame> - the updated game
   */
  public async togglePlatinum(gameId: string): Promise<Videogame> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { data: currentEntry, error: fetchError } = await this._supabaseClient
      .from('user_game_library')
      .select('platinum')
      .eq('user_id', session.user.id)
      .eq('game_id', gameId)
      .single();

    if (fetchError) throw fetchError;

    const newPlatinumStatus = !currentEntry.platinum;
    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({
        platinum: newPlatinumStatus,
        platinum_date: newPlatinumStatus ? new Date().toISOString() : null
      })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, {
      platinum: newPlatinumStatus,
      platinum_date: newPlatinumStatus ? new Date() : undefined
    });

    return this._getUpdatedGame(gameId);
  }

  /**
   * Get all games with platinum trophies
   * @returns Promise<Videogame[]> - array of games with platinum status
   */
  public async getPlatinumGames(): Promise<Videogame[]> {
    await this.loadFavorites();
    const session = await this.getSession();
    if (!session) return [];

    const effectiveUserId = await this._getEffectiveUserId(session);
    const { data, error } = await this._supabaseClient
      .from('user_game_library')
      .select(this.LIBRARY_SELECT)
      .eq('user_id', effectiveUserId)
      .eq('platinum', true)
      .order('platinum_date', { ascending: false });

    if (error) throw error;

    return (data || []).map(item => this._mapLibraryEntry(item));
  }

  /**
   * Update the platinum date of a game
   * @param gameId The ID of the game to update
   * @param date The new platinum date
   * @returns Promise<Videogame> - the updated game
   */
  public async updatePlatinumDate(gameId: string, date: Date): Promise<Videogame> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_game_library')
      .update({ platinum_date: date.toISOString() })
      .eq('user_id', session.user.id)
      .eq('game_id', gameId);

    if (error) throw error;

    this._syncAfterUpdate(gameId, { platinum_date: date });

    return this._getUpdatedGame(gameId);
  }

  public async getAllProfiles(): Promise<Profile[]> {
    const { data, error } = await this._supabaseClient
      .from('profiles')
      .select('id, name, description, image_url')
      .order('name', { ascending: true });

    if (error) throw error;
    return data || [];
  }

  public async getVideogamesForUser(userId: string): Promise<Videogame[]> {
    const session = await this.getSession();
    if (!session) return [];

    const { data, error } = await this._supabaseClient
      .from('user_game_library')
      .select(this.LIBRARY_SELECT)
      .eq('user_id', userId);

    if (error) throw error;
    if (!data) return [];

    return data.map(item => this._mapLibraryEntry(item));
  }

  public async getAnnualTierLists(): Promise<AnnualTierListRecord[]> {
    const session = await this.getSession();
    if (!session) return [];

    const effectiveUserId = await this._getEffectiveUserId(session);
    const { data, error } = await this._supabaseClient
      .from('user_tier_lists')
      .select('id, year, title, tiers, updated_at, is_public')
      .eq('user_id', effectiveUserId)
      .order('year', { ascending: false });

    if (error && this._isMissingColumnError(error, 'is_public')) {
      const fallback = await this._supabaseClient
        .from('user_tier_lists')
        .select('id, year, title, tiers, updated_at')
        .eq('user_id', effectiveUserId)
        .order('year', { ascending: false });
      if (fallback.error) throw fallback.error;
      return (fallback.data ?? []) as AnnualTierListRecord[];
    }

    if (error) throw error;
    return (data ?? []) as AnnualTierListRecord[];
  }

  public async upsertAnnualTierList(payload: {
    readonly year: number;
    readonly title: string;
    readonly tiers: unknown;
    readonly is_public?: boolean;
  }): Promise<AnnualTierListRecord> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const row: Record<string, unknown> = {
      user_id: session.user.id,
      year: payload.year,
      title: payload.title,
      tiers: payload.tiers,
      updated_at: new Date().toISOString()
    };
    if (payload.is_public !== undefined) {
      row['is_public'] = payload.is_public;
    }

    const { data, error } = await this._supabaseClient
      .from('user_tier_lists')
      .upsert(row, { onConflict: 'user_id,year' })
      .select('id, year, title, tiers, updated_at, is_public')
      .single();

    if (error && this._isMissingColumnError(error, 'is_public')) {
      delete row['is_public'];
      const fallback = await this._supabaseClient
        .from('user_tier_lists')
        .upsert(row, { onConflict: 'user_id,year' })
        .select('id, year, title, tiers, updated_at')
        .single();
      if (fallback.error) throw fallback.error;
      return fallback.data as AnnualTierListRecord;
    }

    if (error) throw error;
    return data as AnnualTierListRecord;
  }

  public async setAnnualTierListPublic(year: number, isPublic: boolean): Promise<AnnualTierListRecord> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { data, error } = await this._supabaseClient
      .from('user_tier_lists')
      .update({
        is_public: isPublic,
        updated_at: new Date().toISOString()
      })
      .eq('user_id', session.user.id)
      .eq('year', year)
      .select('id, year, title, tiers, updated_at, is_public')
      .single();

    if (error) throw error;
    return data as AnnualTierListRecord;
  }

  public async getPublicTierList(id: string): Promise<PublicTierListPayload | null> {
    const { data, error } = await this._supabaseClient.rpc('get_public_tier_list', {
      p_id: id
    });

    if (error) throw error;
    return (data as PublicTierListPayload | null) ?? null;
  }

  private _isMissingColumnError(error: { code?: string; message?: string }, columnName: string): boolean {
    if (error.code === '42703' || error.code === 'PGRST204') return true;
    const msg = (error.message ?? '').toLowerCase();
    return msg.includes(columnName.toLowerCase()) && (msg.includes('does not exist') || msg.includes('schema cache'));
  }

  public async deleteAnnualTierList(year: number): Promise<void> {
    const session = await this.getSession();
    if (!session) throw new Error('No hay sesión activa');

    const { error } = await this._supabaseClient
      .from('user_tier_lists')
      .delete()
      .eq('user_id', session.user.id)
      .eq('year', year);

    if (error) throw error;
  }
}