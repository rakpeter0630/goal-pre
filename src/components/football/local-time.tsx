'use client';

import { useEffect, useState } from 'react';
import { formatTimeUtc } from '@/lib/format';

/**
 * Kick-off time in the visitor's own time zone. The server renders UTC
 * (deterministic) and the browser swaps in local time after hydration.
 */
export function LocalTime({ iso, withDate = false }: { iso: string; withDate?: boolean }) {
  const [text, setText] = useState(() => formatTimeUtc(iso));
  useEffect(() => {
    const options: Intl.DateTimeFormatOptions = withDate
      ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { hour: '2-digit', minute: '2-digit' };
    setText(new Intl.DateTimeFormat(undefined, options).format(new Date(iso)));
  }, [iso, withDate]);
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {text}
    </time>
  );
}
