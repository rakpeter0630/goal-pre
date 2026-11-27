import type { MatchHistoryRepository, PredictionRepository } from '@/application/ports/prediction-repositories';
import { resolveConfig, type EngineConfig } from '@/domain/predictions/engine/config';
import { predictMatch } from '@/domain/predictions/engine/predict';
import type { InsufficientDataReason, MatchPrediction } from '@/domain/predictions/engine/types';
import { toPredictionDraftRecord } from './prediction-record';

const DAY_MS = 86_400_000;

export type IssuePredictionResult =
  | { readonly status: 'issued'; readonly predictionId: string; readonly published: boolean; readonly prediction: MatchPrediction }
  | { readonly status: 'insufficient_data'; readonly reasons: readonly InsufficientDataReason[] }
  | { readonly status: 'rejected'; readonly reason: 'fixture_not_found' | 'already_started' | 'not_scheduled' };

export interface IssuePredictionDeps {
  readonly history: MatchHistoryRepository;
  readonly predictions: PredictionRepository;
  readonly config?: Partial<EngineConfig>;
  readonly clock?: () => Date;
}

/**
 * Generates a statistical prediction for an upcoming fixture and stores it.
 * Nothing is written when the data does not meet the minimum sample rules.
 */
export class IssuePrediction {
  private readonly config: EngineConfig;
  private readonly clock: () => Date;

  constructor(private readonly deps: IssuePredictionDeps) {
    this.config = resolveConfig(deps.config);
    this.clock = deps.clock ?? (() => new Date());
  }

  async execute(input: { readonly fixtureId: string; readonly publish?: boolean; readonly createdBy?: string | null }): Promise<IssuePredictionResult> {
    const fixture = await this.deps.history.getFixture(input.fixtureId);
    if (!fixture) return { status: 'rejected', reason: 'fixture_not_found' };
    if (fixture.status !== 'scheduled') return { status: 'rejected', reason: 'not_scheduled' };

    const now = this.clock();
    if (Date.parse(fixture.kickoffAt) <= now.getTime()) return { status: 'rejected', reason: 'already_started' };

    const history = await this.deps.history.getCompletedMatches({
      leagueId: fixture.leagueId,
      since: new Date(now.getTime() - this.config.lookbackDays * DAY_MS).toISOString(),
      before: now.toISOString(),
    });

    const result = predictMatch(
      history,
      {
        fixtureId: fixture.id,
        kickoffAt: fixture.kickoffAt,
        homeTeamId: fixture.homeTeamId,
        awayTeamId: fixture.awayTeamId,
        neutralVenue: fixture.neutralVenue,
      },
      { asOf: now, config: this.config },
    );
    if (!result.ok) return { status: 'insufficient_data', reasons: result.reasons };

    const predictionId = await this.deps.predictions.createDraft(toPredictionDraftRecord(result.prediction), input.createdBy ?? null);
    const publish = input.publish ?? true;
    if (publish) await this.deps.predictions.publish(predictionId);

    return { status: 'issued', predictionId, published: publish, prediction: result.prediction };
  }
}
