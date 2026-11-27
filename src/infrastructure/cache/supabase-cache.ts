import 'server-only';

import type { Cache } from '@/application/ports/cache';
import type { ServiceSupabaseClient } from '@/infrastructure/supabase/service-client';

/** Shared response cache in the `api_cache` table (service role only). */
export class SupabaseCache implements Cache {
  constructor(
    private readonly db: ServiceSupabaseClient,
    private readonly provider: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const { data, error } = await this.db
      .from('api_cache')
      .select('payload')
      .eq('cache_key', key)
      .gt('expires_at', this.now().toISOString())
      .maybeSingle();
    if (error) throw new Error(`api_cache read failed: ${error.message}`);
    return data ? (data.payload as T) : undefined;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    const expiresAt = new Date(this.now().getTime() + ttlSeconds * 1000).toISOString();
    const { error } = await this.db
      .from('api_cache')
      .upsert({ cache_key: key, provider: this.provider, payload: value, expires_at: expiresAt }, { onConflict: 'cache_key' });
    if (error) throw new Error(`api_cache write failed: ${error.message}`);
  }

  async delete(key: string): Promise<void> {
    const { error } = await this.db.from('api_cache').delete().eq('cache_key', key);
    if (error) throw new Error(`api_cache delete failed: ${error.message}`);
  }
}
