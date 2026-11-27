'use client';

import { useSyncExternalStore } from 'react';
import { formatTimeUtc } from '@/lib/format';

const subscribe = () => () => undefined;

/**
 * Kick-off time in the visitor's own time zone. The server (and hydration)
 * render UTC, which is deterministic; once mounted in the browser the local
 * time is shown instead.
 */
export function LocalTime({ iso, withDate = false }: { iso: string; withDate?: boolean }) {
  const isBrowser = useSyncExternalStore(subscribe, () => true, () => false);
  const text = isBrowser
    ? new Intl.DateTimeFormat(
        undefined,
        withDate ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' },
      ).format(new Date(iso))
    : formatTimeUtc(iso);
  return <time dateTime={iso}>{text}</time>;
}
