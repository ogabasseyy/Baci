import { Star } from 'lucide-react';
import { BACI_GOOGLE_REVIEW_URL } from '@/lib/post-purchase-actions';

export function OrderSuccessGoogleReviewLink({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <a
      href={BACI_GOOGLE_REVIEW_URL}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center justify-center gap-2 px-6 py-4 bg-store-background text-store-background-text font-bold rounded-xl border border-store-border hover:bg-store-secondary hover:text-store-secondary-text transition-colors w-full"
    >
      <Star size={18} />
      Leave a Google Review
    </a>
  );
}
