-- =============================================================================
-- The remaining football-data.org free-tier competitions.
--
-- Brasileirão and Copa Libertadores are active. The World Cup and the European
-- Championship only have matches during the tournament, so they start inactive:
-- switch them on in /admin/leagues when the next edition begins.
-- strength_coefficient values are starting priors only.
-- Safe to re-run.
-- =============================================================================

insert into public.leagues
  (slug, name, short_name, type, country_code, country_name, tier, strength_coefficient, display_order, is_active, external_provider, external_id)
values
  ('brasileirao-serie-a', 'Campeonato Brasileiro Série A', 'Brasileirão', 'domestic_league', 'BR', 'Brazil',        1, 0.8000, 120, true,  'football-data', 'BSA'),
  ('copa-libertadores',   'Copa Libertadores',             'Libertadores', 'continental',    null, 'South America', null, 0.8500, 130, true,  'football-data', 'CLI'),
  ('fifa-world-cup',      'FIFA World Cup',                'World Cup',   'international',   null, 'World',         null, 1.0000, 140, false, 'football-data', 'WC'),
  ('uefa-euro',           'UEFA European Championship',    'EURO',        'international',   null, 'Europe',        null, 1.0000, 150, false, 'football-data', 'EC')
on conflict (slug) do nothing;
