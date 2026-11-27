import { CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import type { FixtureStatus } from '@/application/ports/read-tables';
import type { FormLetter, TeamView } from '@/application/views/types';
import { Badge } from '@/components/ui/badge';
import { decimal, percent, relativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';

const SIZES = { sm: 'size-6 text-[10px]', md: 'size-9 text-xs', lg: 'size-14 text-base' } as const;

/** Team logo, or initials when no logo is stored. Decorative: the name is always shown next to it. */
export function TeamCrest({ team, size = 'md', className }: { team: Pick<TeamView, 'name' | 'logoUrl'>; size?: keyof typeof SIZES; className?: string }) {
  const initials = team.name
    .split(/\s+/)
    .filter((w) => /[A-Za-zÀ-ž]/.test(w[0] ?? ''))
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  if (team.logoUrl) {
    // Plain <img> on purpose: tiny decorative logos from external provider domains. next/image would need
    // every logo host allow-listed and would spend the Vercel Hobby image-optimisation quota.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={team.logoUrl} alt="" aria-hidden loading="lazy" referrerPolicy="no-referrer" className={cn('shrink-0 rounded-full bg-elevated object-contain p-0.5', SIZES[size], className)} />;
  }
  return (
    <span aria-hidden className={cn('inline-flex shrink-0 items-center justify-center rounded-full border border-border bg-elevated font-semibold text-muted-foreground', SIZES[size], className)}>
      {initials || '?'}
    </span>
  );
}

const FORM_STYLE: Record<FormLetter, { className: string; word: string }> = {
  W: { className: 'bg-home/20 text-green-300 ring-home/40', word: 'Win' },
  D: { className: 'bg-draw/25 text-slate-200 ring-draw/50', word: 'Draw' },
  L: { className: 'bg-destructive/15 text-red-300 ring-destructive/35', word: 'Loss' },
};

/** Recent results, most recent first. Letters carry the meaning; colour only reinforces it. */
export function FormGuide({ results, label, className }: { results: readonly FormLetter[]; label: string; className?: string }) {
  if (results.length === 0) return <span className={cn('text-xs text-muted-foreground', className)}>No recent results</span>;
  return (
    <ol aria-label={`${label}: last ${results.length} results, most recent first`} className={cn('flex items-center gap-1', className)}>
      {results.map((r, i) => (
        <li key={i} className={cn('inline-flex size-5 items-center justify-center rounded text-[10px] font-bold ring-1 ring-inset', FORM_STYLE[r].className)}>
          <span aria-hidden>{r}</span>
          <span className="sr-only">{FORM_STYLE[r].word}</span>
        </li>
      ))}
    </ol>
  );
}

export function StatusBadge({ status }: { status: FixtureStatus }) {
  switch (status) {
    case 'live':
      return (
        <Badge variant="live">
          <span className="size-1.5 animate-pulse rounded-full bg-red-400" aria-hidden />
          Live
        </Badge>
      );
    case 'finished':
      return <Badge variant="neutral">Full time</Badge>;
    case 'scheduled':
      return null;
    default:
      return <Badge variant="warning">{status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
  }
}

/** Stacked 1X2 bar with 2px gaps between segments and always-visible labels. */
export function ProbabilityBar({
  probabilities,
  homeLabel = 'Home',
  awayLabel = 'Away',
  size = 'md',
  showLabels = true,
}: {
  probabilities: { home: number; draw: number; away: number };
  homeLabel?: string;
  awayLabel?: string;
  size?: 'sm' | 'md' | 'lg';
  showLabels?: boolean;
}) {
  const { home, draw, away } = probabilities;
  const height = size === 'lg' ? 'h-3' : size === 'sm' ? 'h-1.5' : 'h-2';
  const description = `Win probabilities: ${homeLabel} ${percent(home)}, draw ${percent(draw)}, ${awayLabel} ${percent(away)}`;
  return (
    <div className="space-y-1.5">
      <div role="img" aria-label={description} className={cn('flex w-full gap-0.5 overflow-hidden rounded-full', height)}>
        <span className="probability-segment rounded-l-full bg-home" style={{ width: `${home * 100}%` }} />
        <span className="probability-segment bg-draw" style={{ width: `${draw * 100}%` }} />
        <span className="probability-segment rounded-r-full bg-away" style={{ width: `${away * 100}%` }} />
      </div>
      {showLabels ? (
        <div aria-hidden className="flex justify-between text-xs tabular-nums text-muted-foreground">
          <span>
            <span className="mr-1 inline-block size-2 rounded-sm bg-home" />
            {homeLabel} <span className="font-semibold text-foreground">{percent(home)}</span>
          </span>
          <span>
            <span className="mr-1 inline-block size-2 rounded-sm bg-draw" />
            Draw <span className="font-semibold text-foreground">{percent(draw)}</span>
          </span>
          <span>
            <span className="mr-1 inline-block size-2 rounded-sm bg-away" />
            {awayLabel} <span className="font-semibold text-foreground">{percent(away)}</span>
          </span>
        </div>
      ) : null}
    </div>
  );
}

function XgRow({ label, value, tone, max }: { label: string; value: number; tone: string; max: number }) {
  return (
    <div className="grid grid-cols-[minmax(0,7rem)_1fr_2.5rem] items-center gap-2 text-sm">
      <span className="truncate text-muted-foreground">{label}</span>
      <span className="h-2 rounded-full bg-muted">
        <span className={cn('block h-2 rounded-full', tone)} style={{ width: `${(value / max) * 100}%` }} />
      </span>
      <span className="text-right font-semibold tabular-nums">{decimal(value)}</span>
    </div>
  );
}

/** Expected goals for both sides as two bars on one shared scale. */
export function XgComparison({ home, away, homeLabel, awayLabel }: { home: number; away: number; homeLabel: string; awayLabel: string }) {
  const max = Math.max(home, away, 0.5);
  return (
    <div className="space-y-2" role="group" aria-label={`Expected goals: ${homeLabel} ${decimal(home)}, ${awayLabel} ${decimal(away)}`}>
      <XgRow label={homeLabel} value={home} tone="bg-home" max={max} />
      <XgRow label={awayLabel} value={away} tone="bg-away" max={max} />
    </div>
  );
}

export function StatTile({ label, value, hint, className }: { label: string; value: string; hint?: string | undefined; className?: string | undefined }) {
  return (
    <div className={cn('rounded-xl border border-border bg-card p-4', className)}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** "Updated 3 h ago" with an icon + word for fresh / stale / missing (never colour alone). */
export function Freshness({ label, at, now, staleAfterHours }: { label: string; at: string | null; now: Date; staleAfterHours: number }) {
  const ageHours = at ? (now.getTime() - Date.parse(at)) / 3_600_000 : Number.POSITIVE_INFINITY;
  const state = !at ? 'missing' : ageHours > staleAfterHours ? 'stale' : 'fresh';
  const Icon = state === 'fresh' ? CheckCircle2 : state === 'stale' ? AlertTriangle : Clock;
  return (
    <li className="flex items-start gap-2 text-sm">
      <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', state === 'fresh' ? 'text-primary' : state === 'stale' ? 'text-warning' : 'text-muted-foreground')} />
      <span>
        <span className="text-foreground">{label}</span>{' '}
        <span className="text-muted-foreground">
          {at ? <time dateTime={at}>{relativeTime(at, now)}</time> : 'not available'}
          {state === 'stale' ? ' · may be out of date' : ''}
        </span>
      </span>
    </li>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-card/40 p-8 text-center">
      <p className="font-medium">{title}</p>
      {children ? <div className="mt-1 text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}
