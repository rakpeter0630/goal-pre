import type { Cache } from '@/application/ports/cache';
import type { Logger } from '@/application/ports/logger';
import { silentLogger } from '@/application/ports/logger';

/**
 * Two-tier cache: a fast per-instance tier in front of a shared tier.
 * A failing shared tier degrades to a cache miss instead of failing the request.
 */
export class LayeredCache implements Cache {
  constructor(
    private readonly local: Cache,
    private readonly shared: Cache,
    private readonly localTtlSeconds = 60,
    private readonly logger: Logger = silentLogger,
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const local = await this.local.get<T>(key);
    if (local !== undefined) return local;

    try {
      const shared = await this.shared.get<T>(key);
      if (shared !== undefined) await this.local.set(key, shared, this.localTtlSeconds);
      return shared;
    } catch (error) {
      this.logger.warn('shared cache read failed', { key, error: String(error) });
      return undefined;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.local.set(key, value, Math.min(ttlSeconds, this.localTtlSeconds));
    try {
      await this.shared.set(key, value, ttlSeconds);
    } catch (error) {
      this.logger.warn('shared cache write failed', { key, error: String(error) });
    }
  }

  async delete(key: string): Promise<void> {
    await this.local.delete(key);
    await this.shared.delete(key);
  }
}
