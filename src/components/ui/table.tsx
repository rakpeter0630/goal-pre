import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Table({ className, ...props }: ComponentProps<'table'>) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn('w-full caption-bottom text-sm tabular-nums', className)} {...props} />
    </div>
  );
}
export const TableHeader = (p: ComponentProps<'thead'>) => <thead {...p} className={cn('[&_tr]:border-b [&_tr]:border-border', p.className)} />;
export const TableBody = (p: ComponentProps<'tbody'>) => <tbody {...p} className={cn('[&_tr:last-child]:border-0', p.className)} />;
export const TableRow = (p: ComponentProps<'tr'>) => <tr {...p} className={cn('border-b border-border/60 transition-colors hover:bg-muted/40', p.className)} />;
export const TableHead = (p: ComponentProps<'th'>) => (
  <th {...p} className={cn('h-10 px-3 text-left align-middle text-xs font-medium uppercase tracking-wide text-muted-foreground', p.className)} />
);
export const TableCell = (p: ComponentProps<'td'>) => <td {...p} className={cn('px-3 py-2.5 align-middle', p.className)} />;
export const TableCaption = (p: ComponentProps<'caption'>) => <caption {...p} className={cn('mt-3 text-xs text-muted-foreground', p.className)} />;
