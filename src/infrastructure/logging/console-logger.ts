import type { LogContext, Logger } from '@/application/ports/logger';

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Readonly<Record<Level, number>> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Structured JSON logs (one line per entry), readable in Vercel logs. */
export function createConsoleLogger(minLevel: Level = 'info', base: LogContext = {}): Logger {
  const log = (level: Level) => (message: string, context?: LogContext) => {
    if (ORDER[level] < ORDER[minLevel]) return;
    const line = JSON.stringify({ level, time: new Date().toISOString(), message, ...base, ...context });
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  };
  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}
