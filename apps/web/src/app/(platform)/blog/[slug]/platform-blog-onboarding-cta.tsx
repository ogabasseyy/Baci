'use client';

import { ArrowRight, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';
import { asRoute } from '@/lib/routes';
import {
  type BlogOnboardingPostInput,
  buildBlogOnboardingHref,
} from './build-blog-onboarding-href';

interface PlatformBlogOnboardingCtaProps {
  post: BlogOnboardingPostInput;
  variant?: 'default' | 'compact';
}

export function PlatformBlogOnboardingCta({
  post,
  variant = 'default',
}: PlatformBlogOnboardingCtaProps) {
  const router = useRouter();
  const inputId = useId();
  const [storeName, setStoreName] = useState('');
  const isCompact = variant === 'compact';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const href = buildBlogOnboardingHref(post, storeName);
    router.push(asRoute(href));
  };

  return (
    <aside
      aria-label={
        isCompact ? 'Quick store name preview' : 'Start your Baci store'
      }
      className={
        isCompact
          ? 'mb-8 rounded-2xl border border-primary/20 bg-primary/5 p-5'
          : 'mt-12 rounded-2xl border border-primary/20 bg-primary/5 p-6 sm:p-8'
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
            <Sparkles className="size-3.5" aria-hidden="true" />
            AI Store Builder
          </p>
          {isCompact ? (
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              See your store live in 60 seconds
            </h2>
          ) : (
            <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              Launch your online store in 2 minutes
            </h2>
          )}
          <p className="text-sm text-muted-foreground">
            {isCompact
              ? 'Type your store name to preview your storefront before creating an account — free to start.'
              : 'Type your store name to preview your live storefront, generate a starter logo, and accept Naira payments — free to start, no card required.'}
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
        >
          <label htmlFor={inputId} className="sr-only">
            Your store name
          </label>
          <input
            id={inputId}
            name="storeName"
            type="text"
            value={storeName}
            onChange={(event) => setStoreName(event.target.value)}
            placeholder="e.g. Lagos Threads"
            maxLength={60}
            autoComplete="organization"
            className="h-11 w-full rounded-xl border border-input bg-background px-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 sm:flex-1"
          />
          <button
            type="submit"
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
          >
            Preview your store
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </aside>
  );
}
