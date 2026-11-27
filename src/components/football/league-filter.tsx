import Link from 'next/link';
import type { LeagueView } from '@/application/views/types';
import { cn } from '@/lib/utils';

/** League filter as plain links (works without JavaScript, shareable URLs). */
export function LeagueFilter({
  leagues,
  active,
  hrefFor,
}: {
  leagues: readonly LeagueView[];
  active: string | undefined;
  hrefFor: (slug: string | undefined) => string;
}) {
  const items = [{ slug: undefined, label: 'All leagues' }, ...leagues.map((l) => ({ slug: l.slug, label: l.shortName ?? l.name }))];
  return (
    <nav aria-label="Filter by league" className="-mx-1 overflow-x-auto pb-1">
      <ul className="flex w-max gap-1.5 px-1">
        {items.map((item) => {
          const isActive = item.slug === active;
          return (
            <li key={item.slug ?? 'all'}>
              <Link
                href={hrefFor(item.slug)}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'inline-flex h-8 items-center rounded-full border px-3 text-sm transition-colors',
                  isActive ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
