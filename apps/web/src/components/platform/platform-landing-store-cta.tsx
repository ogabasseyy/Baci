'use client';

import { ArrowRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useId, useState } from 'react';
import { asRoute } from '@/lib/routes';

interface PlatformLandingStoreCtaProps {
  source: 'landing' | 'compare';
  article: string;
  category?: string;
  placeholder?: string;
  buttonLabel?: string;
}

export function PlatformLandingStoreCta({
  source,
  article,
  category,
  placeholder = 'Enter your store name (e.g. Lagos Threads)',
  buttonLabel = 'Preview your store free',
}: PlatformLandingStoreCtaProps) {
  const router = useRouter();
  const inputId = useId();
  const [storeName, setStoreName] = useState('');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const params = new URLSearchParams({
      source,
      article,
    });
    if (category) {
      params.set('category', category);
    }
    const trimmed = storeName.trim().slice(0, 60);
    if (trimmed.length >= 2) {
      params.set('name', trimmed);
    }
    router.push(asRoute(`/onboarding?${params.toString()}`));
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-xl flex-col gap-3 sm:flex-row sm:items-center"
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
        placeholder={placeholder}
        maxLength={60}
        autoComplete="organization"
        className="h-12 w-full rounded-xl border border-input bg-background px-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 sm:flex-1"
      />
      <button
        type="submit"
        className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
      >
        {buttonLabel}
        <ArrowRight className="size-4" aria-hidden="true" />
      </button>
    </form>
  );
}
