export const JOB_INFO = {
  'sync-leagues': { label: 'Sync leagues & seasons', description: 'Seasons and coverage for active leagues · 1 API request' },
  'sync-teams': { label: 'Sync teams', description: 'Current-season teams · 1 request per league' },
  'sync-fixtures': { label: 'Sync fixtures & results', description: 'Last 3 + next 14 days, including final scores · 1 request per league' },
  'sync-match-details': { label: 'Update team statistics', description: 'xG, shots, etc. for finished matches · 1 request per 20 matches' },
  'reconcile-predictions': { label: 'Reconcile predictions', description: 'Score published predictions against final results · no API requests' },
  'generate-predictions': { label: 'Generate predictions', description: 'Fixtures in the next 72 h, refreshed within 24 h of kick-off · no API requests' },
} as const;
