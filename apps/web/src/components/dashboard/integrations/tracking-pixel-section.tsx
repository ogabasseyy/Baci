'use client';

import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';

interface TrackingPixelSectionProps {
  platform: string;
  pixelId: string;
  pixelPlaceholder?: string;
  tokenConfigured?: boolean;
  onDisconnect?: () => Promise<void>;
  onClearPixel?: () => Promise<void>;
  clearPixelLabel?: string;
  pixelLabel: string;
  tokenLabel?: string;
  validationError?: string | null;
  onPixelIdChange?: (value: string) => void;
  suppressSaveToast?: boolean;
  // biome-ignore lint/suspicious/noConfusingVoidType: Callers return void on normal saves or false when client-side validation bails out.
  onSave: (pixelId: string, token: string) => Promise<boolean | void>;
  description?: string;
  children?: React.ReactNode;
}

export function TrackingPixelSection({
  platform,
  pixelId,
  pixelPlaceholder,
  tokenConfigured,
  onDisconnect,
  onClearPixel,
  clearPixelLabel,
  pixelLabel,
  tokenLabel,
  validationError,
  onPixelIdChange,
  suppressSaveToast = false,
  onSave,
  description,
  children,
}: TrackingPixelSectionProps) {
  const [localPixelId, setLocalPixelId] = useState(pixelId);
  const [prevPixelId, setPrevPixelId] = useState(pixelId);
  if (pixelId !== prevPixelId) {
    setPrevPixelId(pixelId);
    setLocalPixelId(pixelId);
  }

  const [localToken, setLocalToken] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const { toast } = useToast();

  const handleSave = () => {
    setIsSaving(true);
    onSave(localPixelId, localToken)
      .then((didSave) => {
        if (didSave === false) {
          return;
        }
        setLocalToken('');
        if (!suppressSaveToast) {
          toast({
            title: 'Settings Saved',
            description: `${platform} tracking settings have been updated.`,
          });
        }
      })
      .catch(() => {
        if (!suppressSaveToast) {
          toast({
            title: 'Error',
            description: 'Failed to save settings.',
            variant: 'destructive',
          });
        }
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  return (
    <Card className="glass">
      <CardHeader>
        <CardTitle>{platform} Tracking</CardTitle>
        <CardDescription>
          {description ||
            'Configure Pixel and Conversion API for better ad tracking.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="pixel-id" className="text-sm font-medium">
            {pixelLabel}
          </label>
          <Input
            id="pixel-id"
            value={localPixelId}
            disabled={isSaving}
            aria-invalid={Boolean(validationError) || undefined}
            onChange={(e) => {
              setLocalPixelId(e.target.value);
              onPixelIdChange?.(e.target.value);
            }}
            placeholder={pixelPlaceholder || `Enter your ${platform} Pixel ID`}
          />
          {validationError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {validationError}
            </p>
          ) : null}
        </div>
        {tokenLabel && (
          <div className="space-y-2">
            <label htmlFor="access-token" className="text-sm font-medium">
              {tokenLabel}
            </label>
            <Input
              id="access-token"
              value={localToken}
              disabled={isSaving}
              onChange={(e) => setLocalToken(e.target.value)}
              type="password"
              placeholder={
                tokenConfigured
                  ? 'Saved securely; enter a replacement'
                  : 'Enter Access Token'
              }
            />
            <p className="text-xs text-muted-foreground">
              {tokenConfigured
                ? 'Credential saved. Leave blank to keep it.'
                : 'Optional: only needed for server-side tracking.'}
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={handleSave} disabled={isSaving}>
            {isSaving ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Saving…
              </>
            ) : (
              'Save Changes'
            )}
          </Button>
          {pixelId && onClearPixel && (
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => {
                setIsSaving(true);
                onClearPixel()
                  .then(() => setLocalPixelId(''))
                  .catch(() => undefined)
                  .finally(() => setIsSaving(false));
              }}
            >
              {clearPixelLabel || 'Remove Pixel ID'}
            </Button>
          )}
          {tokenConfigured && onDisconnect && (
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => {
                setIsSaving(true);
                onDisconnect()
                  .then(() => setLocalToken(''))
                  .catch(() =>
                    toast({
                      title: 'Disconnect failed',
                      variant: 'destructive',
                    })
                  )
                  .finally(() => setIsSaving(false));
              }}
            >
              Disconnect server tracking
            </Button>
          )}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}
