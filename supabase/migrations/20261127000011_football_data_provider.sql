-- =============================================================================
-- Map the seeded leagues to football-data.org (free tier) competition codes.
--
-- The API-Football free plan only serves past seasons, so fixtures come from
-- football-data.org instead (FOOTBALL_DATA_PROVIDER=football-data). Its free
-- tier has no Europa League or Conference League: those two are deactivated
-- and keep their API-Football ids.
--
-- Safe to re-run. Only leagues still mapped to the original API-Football ids
-- are touched, so manual changes made afterwards are kept.
-- =============================================================================

update public.leagues l
set external_provider = 'football-data',
    external_id       = m.code
from (values
  ('premier-league', '39',  'PL'),
  ('la-liga',        '140', 'PD'),
  ('bundesliga',     '78',  'BL1'),
  ('serie-a',        '135', 'SA'),
  ('ligue-1',        '61',  'FL1'),
  ('uefa-champions-league', '2', 'CL'),
  ('championship',   '40',  'ELC'),
  ('eredivisie',     '88',  'DED'),
  ('primeira-liga',  '94',  'PPL')
) as m(slug, api_football_id, code)
where l.slug = m.slug
  and l.external_provider = 'api-football'
  and l.external_id = m.api_football_id;

update public.leagues
set is_active = false
where slug in ('uefa-europa-league', 'uefa-conference-league')
  and external_provider = 'api-football';
