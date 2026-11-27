import 'server-only';

import { MemoryReadTables } from '@/infrastructure/memory/memory-read-tables';
import { buildDevDataset } from './dataset';

const REBUILD_AFTER_MS = 30 * 60_000;
let cached: { builtAt: number; tables: MemoryReadTables } | null = null;

/** Development-only data source. Rebuilt periodically so "today" stays current. */
export function getFixtureTables(now = new Date()): MemoryReadTables {
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('Development fixtures cannot be used in production');
  }
  if (!cached || now.getTime() - cached.builtAt > REBUILD_AFTER_MS) {
    cached = { builtAt: now.getTime(), tables: new MemoryReadTables(buildDevDataset(now)) };
  }
  return cached.tables;
}
