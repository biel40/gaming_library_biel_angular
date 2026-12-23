import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FALLBACK_COVER_URL } from '../../services/game-search/game-search.service';
import { NotificationService } from '../../services/notification/notification.service';
import { SupabaseService } from '../../services/supabase/supabase.service';
import { ManualGameFormComponent } from './manual-game-form.component';

describe('ManualGameFormComponent', () => {
  const supabase = { isReadOnlyUser: vi.fn(), getVideogames: vi.fn(), addVideogame: vi.fn() };
  const notifications = { info: vi.fn(), success: vi.fn(), error: vi.fn() };
  let component: ManualGameFormComponent;

  beforeEach(() => {
    supabase.isReadOnlyUser.mockResolvedValue(false);
    supabase.getVideogames.mockResolvedValue([]);
    supabase.addVideogame.mockResolvedValue({ id: '1' });
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: supabase },
        { provide: NotificationService, useValue: notifications }
      ]
    });
    component = TestBed.runInInjectionContext(() => new ManualGameFormComponent());
  });

  it('saves a game with only a name and clears the form', async () => {
    component.name.set('  Pokémon Z ');
    await component.save();

    expect(supabase.addVideogame).toHaveBeenCalledWith({
      name: 'Pokémon Z', description: '', image_url: FALLBACK_COVER_URL, genre: '', platform: '', releaseDate: undefined
    });
    expect(notifications.success).toHaveBeenCalled();
    expect(component.name()).toBe('');
  });

  it('does not save without a name or with an invalid cover URL', async () => {
    component.name.set('   ');
    await component.save();
    component.name.set('Pokémon Z');
    component.imageUrl.set('javascript:alert(1)');
    await component.save();

    expect(supabase.addVideogame).not.toHaveBeenCalled();
  });

  it('detects games already in the library ignoring case', async () => {
    supabase.getVideogames.mockResolvedValue([{ id: '1', name: 'Pokémon Z' }]);
    component.name.set('POKÉMON z');
    await component.save();

    expect(supabase.addVideogame).not.toHaveBeenCalled();
    expect(notifications.info).toHaveBeenCalled();
  });

  it('blocks read-only users', async () => {
    supabase.isReadOnlyUser.mockResolvedValue(true);
    component.name.set('Pokémon Z');
    await component.save();

    expect(supabase.addVideogame).not.toHaveBeenCalled();
  });

  it('keeps the entered data when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    supabase.addVideogame.mockRejectedValue(new Error('offline'));
    component.name.set('Pokémon Z');
    await component.save();

    expect(notifications.error).toHaveBeenCalled();
    expect(component.name()).toBe('Pokémon Z');
    expect(component.saving()).toBe(false);
  });
});
