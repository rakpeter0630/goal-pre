import { PageSkeleton } from '@/components/layout/page-skeleton';

// Only on routes that never call notFound(): a loading boundary starts streaming, which fixes the HTTP status at 200.
export default PageSkeleton;
