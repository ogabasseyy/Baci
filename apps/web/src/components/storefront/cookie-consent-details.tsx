'use client';

import { Settings2, Shield, X } from 'lucide-react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { ThemedButton } from '@/components/themed';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import styles from './cookie-consent.module.css';

interface CookiePreferences {
  necessary: boolean;
  functional: boolean;
  analytics: boolean;
  marketing: boolean;
}

interface CookieConsentDetailsProps {
  closeDetailsRef: RefObject<HTMLButtonElement | null>;
  id: string;
  onCloseDetails: () => void;
  onSavePreferences: () => void;
  preferences: CookiePreferences;
  setPreferences: Dispatch<SetStateAction<CookiePreferences>>;
}

export function CookieConsentDetails({
  closeDetailsRef,
  id,
  onCloseDetails,
  onSavePreferences,
  preferences,
  setPreferences,
}: CookieConsentDetailsProps) {
  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center justify-center size-10 rounded-full bg-primary/10 shrink-0">
            <Settings2 className="size-5 text-primary" />
          </div>
          <div>
            <h3 className="font-semibold text-lg">Cookie Preferences</h3>
            <p
              id={`${id}-description`}
              className="text-sm text-muted-foreground"
            >
              Manage your cookie settings below. Necessary cookies are always
              enabled.
            </p>
          </div>
        </div>
        <button
          ref={closeDetailsRef}
          type="button"
          onClick={onCloseDetails}
          className="inline-flex min-h-11 min-w-11 items-center justify-center text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted"
          aria-label="Close details"
        >
          <X className="size-5" />
        </button>
      </div>

      <div className={cn(styles.preferences, 'grid gap-3 sm:grid-cols-2 pr-2')}>
        <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
          <div className="flex items-center justify-center size-8 rounded-lg bg-green-500/10 shrink-0">
            <Shield className="size-4 text-green-600" />
          </div>
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <span className="font-medium text-sm">Necessary</span>
              <span className="text-xs text-green-600 font-medium bg-green-500/10 px-2 py-0.5 rounded-full">
                Required
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Essential for the website to function properly. Cannot be
              disabled.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
          <input
            type="checkbox"
            id={`${id}-functional`}
            checked={preferences.functional}
            onChange={(e) =>
              setPreferences((p) => ({
                ...p,
                functional: e.target.checked,
              }))
            }
            className="mt-1 size-4 rounded border-gray-300 text-primary focus:ring-primary"
          />
          <label
            htmlFor={`${id}-functional`}
            className="flex-1 cursor-pointer select-none"
          >
            <span className="font-medium text-sm">Functional</span>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Remember your preferences and settings for a better experience.
            </p>
          </label>
        </div>

        <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
          <input
            type="checkbox"
            id={`${id}-analytics`}
            checked={preferences.analytics}
            onChange={(e) =>
              setPreferences((p) => ({
                ...p,
                analytics: e.target.checked,
              }))
            }
            className="mt-1 size-4 rounded border-gray-300 text-primary focus:ring-primary"
          />
          <label
            htmlFor={`${id}-analytics`}
            className="flex-1 cursor-pointer select-none"
          >
            <span className="font-medium text-sm">Analytics</span>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Help us improve our site by understanding how you use it.
            </p>
          </label>
        </div>

        <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/50 border border-border/50">
          <input
            type="checkbox"
            id={`${id}-marketing`}
            checked={preferences.marketing}
            onChange={(e) =>
              setPreferences((p) => ({
                ...p,
                marketing: e.target.checked,
              }))
            }
            className="mt-1 size-4 rounded border-gray-300 text-primary focus:ring-primary"
          />
          <label
            htmlFor={`${id}-marketing`}
            className="flex-1 cursor-pointer select-none"
          >
            <span className="font-medium text-sm">Marketing</span>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Allow us to show you relevant content and promotions.
            </p>
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-border/50 mt-4">
        <Button
          variant="ghost"
          size="sm"
          onClick={onCloseDetails}
          className="text-muted-foreground min-h-11"
        >
          Cancel
        </Button>
        <ThemedButton
          colorRole="primary"
          size="sm"
          onClick={onSavePreferences}
          className="min-h-11 px-6"
        >
          Save Preferences
        </ThemedButton>
      </div>
    </div>
  );
}
