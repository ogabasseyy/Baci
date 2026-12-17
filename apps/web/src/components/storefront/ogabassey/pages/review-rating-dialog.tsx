'use client';

import { Loader2, Star } from 'lucide-react';
import { useState } from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';

export interface ReviewRatingProduct {
  id: string;
  name: string;
  image: string;
}

interface ReviewRatingDialogProps {
  onClose: () => void;
  product: ReviewRatingProduct;
  onSubmit: (rating: number) => Promise<boolean>;
  onRestoreFocus: () => void;
}

export function ReviewRatingDialog({
  onClose,
  product,
  onSubmit,
  onRestoreFocus,
}: ReviewRatingDialogProps) {
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [submissionFailed, setSubmissionFailed] = useState(false);

  const handleSubmit = async () => {
    if (!rating || isSubmitting) return;
    setSubmissionFailed(false);
    setIsSubmitting(true);
    const submitted = await onSubmit(rating);
    setIsSubmitting(false);
    if (submitted) {
      onClose();
    } else {
      setSubmissionFailed(true);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onClose();
      }}
    >
      <DialogContent
        className="w-[calc(100%_-_2rem)] max-h-[calc(100dvh_-_2rem)] max-w-sm overflow-y-auto rounded-2xl border bg-background p-6 text-foreground"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <div className="text-center mb-2">
          <div className="ogabassey-product-card-image-surface size-16 bg-gray-50 rounded-xl border border-gray-100 p-2 mx-auto mb-4 flex items-center justify-center relative">
            <CdnFormatImage
              src={product.image}
              alt={product.name}
              fill
              sizes="64px"
              className="object-contain mix-blend-multiply p-2"
            />
          </div>
          <DialogTitle>{product.name}</DialogTitle>
          <DialogDescription className="mt-2">
            How would you rate this product?
          </DialogDescription>
        </div>

        {/* Star Rating Interaction */}
        <div className="flex justify-center gap-1 sm:gap-2">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              onMouseEnter={() => setHoverRating(star)}
              onMouseLeave={() => setHoverRating(0)}
              onClick={() => setRating(star)}
              disabled={isSubmitting}
              aria-label={`Rate ${star} out of 5 stars`}
              aria-pressed={rating === star}
              className="grid size-11 place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <Star
                aria-hidden="true"
                size={26}
                className={`transition-colors duration-200 ${
                  (hoverRating || rating) >= star
                    ? 'fill-yellow-400 text-yellow-400 drop-shadow-xs'
                    : 'text-muted-foreground'
                }`}
                strokeWidth={1.5}
              />
            </button>
          ))}
        </div>

        {/* Feedback Text */}
        <div className="text-center text-sm font-bold text-foreground min-h-6">
          {(hoverRating || rating) === 1 && 'Poor 😞'}
          {(hoverRating || rating) === 2 && 'Fair 😐'}
          {(hoverRating || rating) === 3 && 'Good 🙂'}
          {(hoverRating || rating) === 4 && 'Very Good 😄'}
          {(hoverRating || rating) === 5 && 'Excellent! 🤩'}
        </div>

        {submissionFailed && (
          <p role="alert" className="text-center text-sm text-foreground">
            You can review each product once. Try again if you haven’t already
            reviewed it.
          </p>
        )}
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={rating === 0 || isSubmitting}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {isSubmitting && (
            <Loader2
              aria-hidden="true"
              className="motion-safe:animate-spin"
              size={20}
            />
          )}
          {isSubmitting ? 'Submitting review…' : 'Submit Review'}
        </button>
      </DialogContent>
    </Dialog>
  );
}
