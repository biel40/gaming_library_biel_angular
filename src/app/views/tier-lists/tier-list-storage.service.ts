import { Injectable, inject, signal } from '@angular/core';
import { AnnualTierListRecord, SupabaseService } from '../../services/supabase/supabase.service';
import { AnnualTierList } from './tier-list.models';
import { normalizeTierRows } from './tier-list.utils';

export type TierListStorageMode = 'supabase' | 'local';

const LOCAL_STORAGE_KEY = 'gaming-library-annual-tier-lists-v1';

@Injectable({
  providedIn: 'root'
})
export class TierListStorageService {
  private readonly _supabaseService = inject(SupabaseService);
  private readonly _storageMode = signal<TierListStorageMode>('supabase');

  public readonly storageMode = this._storageMode.asReadonly();

  public async loadAll(): Promise<AnnualTierList[]> {
    try {
      const records = await this._supabaseService.getAnnualTierLists();
      this._storageMode.set('supabase');
      return records
        .map(record => this.mapRecord(record))
        .sort((a, b) => b.year - a.year);
    } catch (error: unknown) {
      if (this.isMissingTableError(error)) {
        this._storageMode.set('local');
        return this.readFromLocalStorage();
      }
      throw error;
    }
  }

  public async save(list: AnnualTierList): Promise<AnnualTierList> {
    if (this._storageMode() === 'local') {
      return this.saveToLocalStorage(list);
    }

    try {
      const saved = await this._supabaseService.upsertAnnualTierList({
        year: list.year,
        title: list.title,
        tiers: list.tiers,
        is_public: list.isPublic
      });
      this._storageMode.set('supabase');
      return this.mapRecord(saved);
    } catch (error: unknown) {
      if (this.isMissingTableError(error)) {
        this._storageMode.set('local');
        return this.saveToLocalStorage(list);
      }
      throw error;
    }
  }

  public async remove(year: number): Promise<void> {
    if (this._storageMode() === 'local') {
      this.removeFromLocalStorage(year);
      return;
    }

    try {
      await this._supabaseService.deleteAnnualTierList(year);
      this._storageMode.set('supabase');
    } catch (error: unknown) {
      if (this.isMissingTableError(error)) {
        this._storageMode.set('local');
        this.removeFromLocalStorage(year);
        return;
      }
      throw error;
    }
  }

  public async setPublic(list: AnnualTierList, isPublic: boolean): Promise<AnnualTierList> {
    if (this._storageMode() === 'local') {
      throw new Error('PUBLIC_SHARE_REQUIRES_SUPABASE');
    }

    const ensured = list.id ? list : await this.save({ ...list, isPublic });
    if (!ensured.id) {
      throw new Error('PUBLIC_SHARE_REQUIRES_SUPABASE');
    }

    const updated = await this._supabaseService.setAnnualTierListPublic(ensured.year, isPublic);
    return this.mapRecord(updated);
  }

  private mapRecord(record: AnnualTierListRecord): AnnualTierList {
    return {
      id: record.id,
      year: Number(record.year),
      title: record.title?.trim() || `Tier List ${record.year}`,
      tiers: normalizeTierRows(record.tiers),
      updatedAt: record.updated_at,
      isPublic: Boolean(record.is_public)
    };
  }

  private isMissingTableError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const err = error as { code?: string; message?: string; status?: number };
    if (err.code === '42P01' || err.code === 'PGRST205') return true;
    const message = (err.message ?? '').toLowerCase();
    return (
      message.includes('user_tier_lists') &&
      (message.includes('does not exist') ||
        message.includes('schema cache') ||
        message.includes('not found'))
    );
  }

  private readFromLocalStorage(): AnnualTierList[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(item => item && typeof item === 'object' && typeof item.year === 'number')
        .map(item => ({
          id: typeof item.id === 'string' ? item.id : undefined,
          year: Number(item.year),
          title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : `Tier List ${item.year}`,
          tiers: normalizeTierRows(item.tiers),
          updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined
        }))
        .sort((a, b) => b.year - a.year);
    } catch {
      return [];
    }
  }

  private writeToLocalStorage(lists: AnnualTierList[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(lists));
    } catch {
      // Ignore storage quota errors
    }
  }

  private saveToLocalStorage(list: AnnualTierList): AnnualTierList {
    const updated: AnnualTierList = {
      ...list,
      updatedAt: new Date().toISOString()
    };
    const existing = this.readFromLocalStorage().filter(item => item.year !== list.year);
    const next = [...existing, updated].sort((a, b) => b.year - a.year);
    this.writeToLocalStorage(next);
    return updated;
  }

  private removeFromLocalStorage(year: number): void {
    const existing = this.readFromLocalStorage().filter(item => item.year !== year);
    this.writeToLocalStorage(existing);
  }
}
