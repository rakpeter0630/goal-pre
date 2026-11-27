import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const STYLES = {
  info: { icon: Info, className: 'border-info/30 bg-info/5 text-sky-200' },
  warning: { icon: AlertTriangle, className: 'border-warning/30 bg-warning/5 text-amber-200' },
  error: { icon: XCircle, className: 'border-destructive/30 bg-destructive/5 text-red-200' },
  success: { icon: CheckCircle2, className: 'border-primary/30 bg-primary/5 text-green-200' },
} as const;

export function Alert({ tone = 'info', title, children, className, ...props }: ComponentProps<'div'> & { tone?: keyof typeof STYLES; title?: string }) {
  const { icon: Icon, className: toneClass } = STYLES[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex gap-3 rounded-lg border p-3 text-sm', toneClass, className)} {...props}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="space-y-1">
        {title ? <p className="font-medium">{title}</p> : null}
        <div className="text-foreground/80">{children}</div>
      </div>
    </div>
  );
}
