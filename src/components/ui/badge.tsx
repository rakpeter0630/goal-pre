import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium [&_svg]:size-3', {
  variants: {
    variant: {
      default: 'bg-primary/15 text-primary ring-1 ring-inset ring-primary/25',
      neutral: 'bg-muted text-muted-foreground ring-1 ring-inset ring-border',
      live: 'bg-destructive/15 text-red-300 ring-1 ring-inset ring-destructive/30',
      warning: 'bg-warning/15 text-amber-300 ring-1 ring-inset ring-warning/30',
      info: 'bg-info/10 text-sky-300 ring-1 ring-inset ring-info/25',
    },
  },
  defaultVariants: { variant: 'default' },
});

export function Badge({ className, variant, ...props }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
