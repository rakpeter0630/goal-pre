/**
 * Hand-written subset of the database types used by the ingestion module.
 *
 * Replace with the generated file once a Supabase project is linked:
 *   supabase gen types typescript --linked > src/infrastructure/supabase/database.types.ts
 */

type Timestamp = string;

type Table<Row, Insert> = {
  Row: Row;
  Insert: Insert;
  Update: Partial<Insert>;
  Relationships: [];
};

export type FixtureStatusEnum =
  | 'scheduled'
  | 'live'
  | 'finished'
  | 'postponed'
  | 'suspended'
  | 'cancelled'
  | 'abandoned'
  | 'awarded';

export type SyncStatusEnum = 'running' | 'success' | 'partial' | 'failed';
export type SyncTriggerEnum = 'cron' | 'admin' | 'system';

export type LeagueRow = {
  id: string;
  slug: string;
  name: string;
  short_name: string | null;
  type: 'domestic_league' | 'domestic_cup' | 'continental' | 'international';
  country_name: string | null;
  logo_url: string | null;
  display_order: number;
  is_active: boolean;
  auto_publish_fixtures: boolean;
  country_code: string | null;
  tier: number | null;
  external_provider: string | null;
  external_id: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type SeasonRow = {
  id: string;
  league_id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
  external_provider: string | null;
  external_id: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type SeasonInsert = {
  league_id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_current?: boolean;
  external_provider?: string | null;
  external_id?: string | null;
};

export type TeamRow = {
  id: string;
  slug: string;
  name: string;
  short_name: string | null;
  country_code: string | null;
  code: string | null;
  founded: number | null;
  venue_name: string | null;
  venue_city: string | null;
  logo_url: string | null;
  is_national_team: boolean;
  external_provider: string | null;
  external_id: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type TeamInsert = {
  slug: string;
  name: string;
  code?: string | null;
  founded?: number | null;
  venue_name?: string | null;
  venue_city?: string | null;
  logo_url?: string | null;
  is_national_team?: boolean;
  external_provider?: string | null;
  external_id?: string | null;
};

export type FixtureRow = {
  id: string;
  league_id: string;
  season_id: string;
  home_team_id: string;
  away_team_id: string;
  kickoff_at: Timestamp;
  status: FixtureStatusEnum;
  round: string | null;
  matchday: number | null;
  venue_name: string | null;
  venue_city: string | null;
  referee: string | null;
  is_neutral_venue: boolean;
  is_published: boolean;
  external_provider: string;
  external_id: string;
  last_synced_at: Timestamp | null;
  details_synced_at: Timestamp | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type FixtureInsert = {
  is_published?: boolean;
  league_id: string;
  season_id: string;
  home_team_id: string;
  away_team_id: string;
  kickoff_at: Timestamp;
  status?: FixtureStatusEnum;
  round?: string | null;
  matchday?: number | null;
  venue_name?: string | null;
  venue_city?: string | null;
  referee?: string | null;
  external_provider?: string;
  external_id?: string;
  last_synced_at?: Timestamp | null;
  details_synced_at?: Timestamp | null;
};

export type MatchResultRow = {
  id: string;
  fixture_id: string;
  home_goals: number;
  away_goals: number;
  home_goals_ht: number | null;
  away_goals_ht: number | null;
  home_goals_et: number | null;
  away_goals_et: number | null;
  home_penalties: number | null;
  away_penalties: number | null;
  is_final: boolean;
  source: string;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type MatchResultInsert = Omit<MatchResultRow, 'id' | 'created_at' | 'updated_at'>;

export type TeamMatchStatsRow = {
  id: string;
  fixture_id: string;
  team_id: string;
  is_home: boolean;
  goals: number | null;
  expected_goals: number | null;
  shots: number | null;
  shots_on_target: number | null;
  possession_pct: number | null;
  passes: number | null;
  pass_accuracy_pct: number | null;
  corners: number | null;
  fouls: number | null;
  offsides: number | null;
  yellow_cards: number | null;
  red_cards: number | null;
  saves: number | null;
  source: string;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type TeamMatchStatsInsert = Omit<TeamMatchStatsRow, 'id' | 'created_at' | 'updated_at'>;

export type ApiSyncLogRow = {
  id: string;
  provider: string;
  job_name: string;
  status: SyncStatusEnum;
  triggered_by: SyncTriggerEnum;
  triggered_by_user: string | null;
  league_id: string | null;
  season_id: string | null;
  started_at: Timestamp;
  finished_at: Timestamp | null;
  duration_ms: number | null;
  request_count: number;
  records_fetched: number;
  records_inserted: number;
  records_updated: number;
  records_failed: number;
  quota_remaining: number | null;
  error_message: string | null;
  error_details: unknown;
  metadata: unknown;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type ApiSyncLogInsert = Partial<Omit<ApiSyncLogRow, 'id' | 'provider' | 'job_name'>> &
  Pick<ApiSyncLogRow, 'provider' | 'job_name'>;

export type ApiCacheRow = {
  cache_key: string;
  provider: string;
  payload: unknown;
  expires_at: Timestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type ApiCacheInsert = Omit<ApiCacheRow, 'created_at' | 'updated_at'>;

export type PredictionStatusEnum = 'draft' | 'published' | 'superseded' | 'void';

export type PredictionRow = {
  id: string;
  fixture_id: string;
  model_name: string;
  model_version: string;
  status: PredictionStatusEnum;
  expected_goals_home: number;
  expected_goals_away: number;
  prob_home_win: number;
  prob_draw: number;
  prob_away_win: number;
  most_likely_home_goals: number;
  most_likely_away_goals: number;
  prob_over_2_5: number | null;
  prob_btts: number | null;
  markets: unknown;
  confidence: number | null;
  analysis: unknown;
  model_inputs: unknown;
  generated_at: Timestamp;
  created_by: string | null;
  published_at: Timestamp | null;
  superseded_at: Timestamp | null;
  superseded_by: string | null;
  voided_reason: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type PredictionInsert = Pick<
  PredictionRow,
  | 'fixture_id'
  | 'model_name'
  | 'model_version'
  | 'expected_goals_home'
  | 'expected_goals_away'
  | 'prob_home_win'
  | 'prob_draw'
  | 'prob_away_win'
  | 'most_likely_home_goals'
  | 'most_likely_away_goals'
> &
  Partial<Pick<PredictionRow, 'prob_over_2_5' | 'prob_btts' | 'markets' | 'confidence' | 'analysis' | 'model_inputs' | 'generated_at' | 'created_by'>>;

export type PredictionScoreRow = {
  id: string;
  prediction_id: string;
  home_goals: number;
  away_goals: number;
  probability: number;
  rank: number | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};
export type PredictionScoreInsert = Omit<PredictionScoreRow, 'id' | 'created_at' | 'updated_at'>;

export type MatchOutcomeEnum = 'home' | 'draw' | 'away';

export type PredictionResultRow = {
  id: string;
  prediction_id: string;
  fixture_id: string;
  predicted_outcome: MatchOutcomeEnum;
  predicted_home_goals: number;
  predicted_away_goals: number;
  actual_home_goals: number;
  actual_away_goals: number;
  actual_outcome: MatchOutcomeEnum;
  outcome_correct: boolean;
  exact_score_correct: boolean;
  prob_actual_outcome: number;
  prob_actual_score: number;
  brier_score: number;
  log_loss: number;
  ranked_probability_score: number | null;
  goals_abs_error: number | null;
  evaluated_at: Timestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type PredictionHistoryViewRow = {
  prediction_id: string;
  fixture_id: string;
  league_id: string;
  kickoff_at: Timestamp;
  home_team_id: string;
  away_team_id: string;
  model_version: string;
  prob_home_win: number;
  prob_draw: number;
  prob_away_win: number;
  expected_goals_home: number;
  expected_goals_away: number;
  predicted_outcome: MatchOutcomeEnum;
  actual_outcome: MatchOutcomeEnum;
  predicted_home_goals: number;
  predicted_away_goals: number;
  actual_home_goals: number;
  actual_away_goals: number;
  outcome_correct: boolean;
  exact_score_correct: boolean;
  brier_score: number;
  log_loss: number;
  ranked_probability_score: number | null;
  evaluated_at: Timestamp;
};

export type ProfileRow = {
  id: string;
  display_name: string | null;
  role: 'user' | 'admin';
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type JobLockRow = {
  job_name: string;
  holder: string;
  acquired_at: Timestamp;
  locked_until: Timestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type ApiRequestUsageRow = {
  provider: string;
  window_kind: 'day' | 'minute';
  window_start: Timestamp;
  request_count: number;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type Database = {
  public: {
    Tables: {
      leagues: Table<LeagueRow, Partial<LeagueRow> & Pick<LeagueRow, 'slug' | 'name'>>;
      seasons: Table<SeasonRow, SeasonInsert>;
      teams: Table<TeamRow, TeamInsert>;
      fixtures: Table<FixtureRow, FixtureInsert>;
      match_results: Table<MatchResultRow, MatchResultInsert>;
      team_match_stats: Table<TeamMatchStatsRow, TeamMatchStatsInsert>;
      api_sync_logs: Table<ApiSyncLogRow, ApiSyncLogInsert>;
      api_cache: Table<ApiCacheRow, ApiCacheInsert>;
      predictions: Table<PredictionRow, PredictionInsert>;
      prediction_scores: Table<PredictionScoreRow, PredictionScoreInsert>;
      prediction_results: Table<PredictionResultRow, Omit<PredictionResultRow, 'id' | 'actual_outcome' | 'outcome_correct' | 'exact_score_correct' | 'created_at' | 'updated_at'>>;
      profiles: Table<ProfileRow, Pick<ProfileRow, 'id'> & Partial<ProfileRow>>;
      job_locks: Table<JobLockRow, Pick<JobLockRow, 'job_name' | 'holder' | 'locked_until'>>;
      api_request_usage: Table<ApiRequestUsageRow, Omit<ApiRequestUsageRow, 'created_at' | 'updated_at'>>;
    };
    Views: {
      public_prediction_history: { Row: PredictionHistoryViewRow; Relationships: [] };
    };
    Functions: {
      acquire_job_lock: {
        Args: { p_job_name: string; p_holder: string; p_ttl_seconds: number };
        Returns: boolean;
      };
      release_job_lock: {
        Args: { p_job_name: string; p_holder: string };
        Returns: undefined;
      };
      publish_prediction: {
        Args: { p_prediction_id: string };
        Returns: PredictionRow;
      };
      consume_api_request: {
        Args: { p_provider: string; p_daily_limit: number; p_minute_limit: number };
        Returns: { allowed: boolean; reason: string | null; used_today: number; retry_after_seconds: number }[];
      };
      record_provider_quota: {
        Args: { p_provider: string; p_daily_limit: number; p_remaining: number };
        Returns: undefined;
      };
    };
    Enums: {
      fixture_status: FixtureStatusEnum;
      sync_status: SyncStatusEnum;
      sync_trigger: SyncTriggerEnum;
    };
    CompositeTypes: { [_ in never]: never };
  };
};
