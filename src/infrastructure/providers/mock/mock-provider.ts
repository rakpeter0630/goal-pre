import type { Logger } from '@/application/ports/logger';
import { MemoryCache } from '@/infrastructure/cache/memory-cache';
import { unlimitedRequestBudget } from '@/infrastructure/rate-limit/memory-request-budget';
import { ApiFootballClient } from '../api-football/client';
import { ApiFootballProvider } from '../api-football/provider';
import type { HttpResponse, HttpTransport } from '../api-football/transport';
import {
  MOCK_FIXTURE_IDS,
  MOCK_LEAGUE_ID,
  MOCK_SEASON,
  fixtureItem,
  fixtureSpecs,
  injuriesResponse,
  leaguesResponse,
  lineupsResponse,
  standingsResponse,
  teamsResponse,
} from './sample-data';

export type MockPlanRestrictedEndpoint = 'standings' | 'injuries' | 'lineups';

export interface MockProviderOptions {
  /** Clock used to place sample fixtures around "now". */
  readonly now?: () => Date;
  /** Simulate a plan that lacks these endpoints (responds like API-Football's `plan` error). */
  readonly planRestricted?: readonly MockPlanRestrictedEndpoint[];
  readonly logger?: Logger;
}

function json(body: unknown): HttpResponse {
  return { status: 200, headers: { get: () => null }, json: async () => body };
}

function envelope(response: readonly unknown[]): HttpResponse {
  return json({ errors: [], results: response.length, paging: { current: 1, total: 1 }, response });
}

function planError(): HttpResponse {
  return json({ errors: { plan: 'Your plan does not include this endpoint (mock).' }, results: 0, paging: { current: 1, total: 1 }, response: [] });
}

/**
 * In-memory transport that answers API-Football URLs with sample payloads.
 * Makes no network calls.
 */
export function createMockApiFootballTransport(options: MockProviderOptions = {}): HttpTransport {
  const now = options.now ?? (() => new Date());
  const restricted = new Set(options.planRestricted ?? []);

  return async (request) => {
    const url = new URL(request.url);
    const q = url.searchParams;
    const isMockSeason = q.get('league') === String(MOCK_LEAGUE_ID) && q.get('season') === String(MOCK_SEASON);

    switch (url.pathname) {
      case '/leagues': {
        const id = q.get('id');
        return envelope(id && id !== String(MOCK_LEAGUE_ID) ? [] : leaguesResponse());
      }
      case '/teams':
        return envelope(isMockSeason ? teamsResponse() : []);

      case '/fixtures': {
        const specs = fixtureSpecs(now());
        const ids = q.get('ids') ?? q.get('id');
        if (ids) {
          const wanted = new Set(ids.split('-').map(Number));
          return envelope(specs.filter((s) => wanted.has(s.id)).map((s) => fixtureItem(s, true)));
        }
        if (!isMockSeason) return envelope([]);
        const from = q.get('from');
        const to = q.get('to');
        const statuses = q.get('status')?.split('-');
        return envelope(
          specs
            .filter((s) => {
              const day = s.kickoff.toISOString().slice(0, 10);
              if (from && day < from) return false;
              if (to && day > to) return false;
              if (statuses && !statuses.includes(s.status)) return false;
              return true;
            })
            .map((s) => fixtureItem(s, false)),
        );
      }
      case '/fixtures/lineups': {
        if (restricted.has('lineups')) return planError();
        const fixture = Number(q.get('fixture'));
        // Only the first finished sample match has published lineups.
        return envelope(fixture === MOCK_FIXTURE_IDS.finishedWithStats ? lineupsResponse() : []);
      }
      case '/standings':
        if (restricted.has('standings')) return planError();
        return envelope(isMockSeason ? standingsResponse() : []);

      case '/injuries': {
        if (restricted.has('injuries')) return planError();
        const all = injuriesResponse(now());
        const fixture = q.get('fixture');
        if (fixture) return envelope(all.filter((i) => String(i.fixture.id) === fixture));
        return envelope(isMockSeason ? all : []);
      }
      default:
        return { status: 404, headers: { get: () => null }, json: async () => ({}) };
    }
  };
}

/**
 * FootballDataProvider backed by local sample data, for development and tests.
 * It runs the real API-Football client and normalisers over a fake transport,
 * so local behaviour matches production apart from the data itself.
 */
export class MockFootballDataProvider extends ApiFootballProvider {
  constructor(options: MockProviderOptions = {}) {
    super({
      client: new ApiFootballClient({
        apiKey: 'mock-api-key',
        transport: createMockApiFootballTransport(options),
        cache: new MemoryCache(),
        budget: unlimitedRequestBudget,
        retryPolicy: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0, maxRetryAfterMs: 0 },
        ...(options.logger ? { logger: options.logger } : {}),
      }),
    });
  }
}
