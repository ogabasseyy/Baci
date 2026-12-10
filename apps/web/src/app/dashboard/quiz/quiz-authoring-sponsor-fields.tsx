'use client';

import { Sparkles } from 'lucide-react';
import type { QuizSponsorDraftFields } from './quiz-admin-actions';

interface QuizAuthoringSponsorFieldsProps {
  value: QuizSponsorDraftFields;
  studyNotesText: string;
  onChange: (next: QuizSponsorDraftFields) => void;
  onStudyNotesTextChange: (text: string) => void;
}

export function parseStudyNotesText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6);
}

export function QuizAuthoringSponsorFields({
  value,
  studyNotesText,
  onChange,
  onStudyNotesTextChange,
}: QuizAuthoringSponsorFieldsProps) {
  return (
    <details className="space-y-4 border-t pt-5">
      <summary className="flex cursor-pointer list-none items-center gap-2 border-b pb-3 text-sm font-semibold">
        <Sparkles className="size-4 text-primary" aria-hidden="true" />
        Sponsor, Study Card &amp; Brand Jingle (Optional)
      </summary>
      <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium">
          Sponsor name
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            maxLength={80}
            placeholder="e.g. Xiaomi · REDMI Nigeria"
            value={value.sponsorName ?? ''}
            onChange={(event) =>
              onChange({ ...value, sponsorName: event.target.value })
            }
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Sponsor tagline
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            maxLength={80}
            placeholder="e.g. Find Your Fit"
            value={value.sponsorTagline ?? ''}
            onChange={(event) =>
              onChange({ ...value, sponsorTagline: event.target.value })
            }
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Sponsor logo URL (https://)
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            placeholder="https://..."
            type="url"
            value={value.sponsorLogoUrl ?? ''}
            onChange={(event) =>
              onChange({ ...value, sponsorLogoUrl: event.target.value })
            }
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Shop product slug (non-winner CTA)
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            maxLength={160}
            placeholder="e.g. redmi-note-17-pro-max-5g"
            value={value.sponsorProductSlug ?? ''}
            onChange={(event) =>
              onChange({ ...value, sponsorProductSlug: event.target.value })
            }
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Brand jingle audio URL (https://)
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            placeholder="https://.../jingle.mp3"
            type="url"
            value={value.audioUrl ?? ''}
            onChange={(event) =>
              onChange({ ...value, audioUrl: event.target.value })
            }
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Brand jingle title
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            maxLength={80}
            placeholder="e.g. REDMI Holiday Jingle"
            value={value.audioTitle ?? ''}
            onChange={(event) =>
              onChange({ ...value, audioTitle: event.target.value })
            }
          />
        </label>
        <label className="grid gap-2 text-sm font-medium md:col-span-2">
          Waiting room study card notes (one bullet per line, max 6)
          <textarea
            className="min-h-24 min-w-0 rounded-lg border bg-background p-3 text-base md:text-sm"
            placeholder={
              '120W HyperCharge fills battery in minutes\n200MP Pro camera with OIS\n120Hz AMOLED display with Gorilla Glass'
            }
            rows={4}
            value={studyNotesText}
            onChange={(event) => onStudyNotesTextChange(event.target.value)}
          />
        </label>
      </div>
    </details>
  );
}
