-- =============================================================================
-- GoalPredict · seed data
-- Runs automatically after migrations on `supabase db reset` (local only).
-- Safe to run repeatedly.
-- External IDs are API-Football league IDs; verify them against your provider
-- account before the first sync. strength_coefficient values are starting
-- priors only; the rating job refines them from inter-league results.
-- =============================================================================

insert into public.leagues
  (slug, name, short_name, type, country_code, country_name, tier, strength_coefficient, display_order, external_provider, external_id)
values
  ('premier-league',          'Premier League',          'EPL',        'domestic_league', 'GB', 'England',     1, 1.0000,  10, 'api-football', '39'),
  ('la-liga',                 'La Liga',                 'La Liga',    'domestic_league', 'ES', 'Spain',       1, 0.9500,  20, 'api-football', '140'),
  ('bundesliga',              'Bundesliga',              'Bundesliga', 'domestic_league', 'DE', 'Germany',     1, 0.9300,  30, 'api-football', '78'),
  ('serie-a',                 'Serie A',                 'Serie A',    'domestic_league', 'IT', 'Italy',       1, 0.9300,  40, 'api-football', '135'),
  ('ligue-1',                 'Ligue 1',                 'Ligue 1',    'domestic_league', 'FR', 'France',      1, 0.8800,  50, 'api-football', '61'),
  ('uefa-champions-league',   'UEFA Champions League',   'UCL',        'continental',     null, 'Europe',   null, 1.0000,  60, 'api-football', '2'),
  ('uefa-europa-league',      'UEFA Europa League',      'UEL',        'continental',     null, 'Europe',   null, 1.0000,  70, 'api-football', '3'),
  ('uefa-conference-league',  'UEFA Conference League',  'UECL',       'continental',     null, 'Europe',   null, 1.0000,  80, 'api-football', '848'),
  ('championship',            'EFL Championship',        'Championship','domestic_league','GB', 'England',     2, 0.7800,  90, 'api-football', '40'),
  ('eredivisie',              'Eredivisie',              'Eredivisie', 'domestic_league', 'NL', 'Netherlands', 1, 0.8000, 100, 'api-football', '88'),
  ('primeira-liga',           'Primeira Liga',           'Liga Portugal','domestic_league','PT','Portugal',    1, 0.8200, 110, 'api-football', '94')
on conflict (slug) do nothing;
