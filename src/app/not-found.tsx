import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="text-sm font-medium text-primary">404</p>
      <h1 className="mt-2 text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-sm text-muted-foreground">The match, team or page you are looking for does not exist or is not published.</p>
      <Button asChild className="mt-6"><Link href="/">Back to the dashboard</Link></Button>
    </div>
  );
}
