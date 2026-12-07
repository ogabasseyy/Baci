'use client';

import { Bell, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { fetchWithCsrf } from '@/lib/api-client';

interface AssuranceSyncCardProps {
  isTestMode: boolean;
  expiringSoonCount?: number;
}

export function AssuranceSyncCard({
  isTestMode,
  expiringSoonCount = 0,
}: AssuranceSyncCardProps) {
  const [syncing, setSyncing] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [remindingExpiry, setRemindingExpiry] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSyncLegacy = async () => {
    setSyncing(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetchWithCsrf('/api/dashboard/insurance/sync-legacy', {
        method: 'POST',
      });
      const json = (await res.json()) as {
        error?: string;
        summary?: {
          fetched: number;
          imported: number;
          updated: number;
          matchedCustomers: number;
          unmatched: number;
          totalAvailable?: number;
          truncated?: boolean;
        };
      };
      if (!res.ok || !json.summary) {
        throw new Error(json.error || 'Failed to sync policies.');
      }
      const {
        fetched,
        imported,
        updated,
        matchedCustomers,
        totalAvailable,
        truncated,
      } = json.summary;
      const truncationNotice = truncated
        ? ` Sync reached page limit (${fetched} of ${totalAvailable ?? fetched}+ total); more policies remain on MyCover.`
        : '';
      setStatusMessage(
        `Synced ${fetched} active policy(s): ${imported} imported (${matchedCustomers} linked to customers), ${updated} updated.${truncationNotice}`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to sync MyCover policies.'
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleNotifyLegacy = async () => {
    setNotifying(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetchWithCsrf(
        '/api/dashboard/insurance/notify-legacy',
        {
          method: 'POST',
        }
      );
      const json = (await res.json()) as {
        error?: string;
        summary?: {
          candidates: number;
          emailed: number;
          pushed: number;
          failed: number;
        };
      };
      if (!res.ok || !json.summary) {
        throw new Error(json.error || 'Failed to notify policyholders.');
      }
      const { candidates, emailed, pushed, failed } = json.summary;
      setStatusMessage(
        `Processed ${candidates} policyholder(s): ${emailed} emailed, ${pushed} app push alerts sent${failed > 0 ? `, ${failed} failed` : ''}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to send notifications.'
      );
    } finally {
      setNotifying(false);
    }
  };

  const handleRemindExpiring = async () => {
    setRemindingExpiry(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetchWithCsrf(
        '/api/dashboard/insurance/remind-expiring',
        {
          method: 'POST',
        }
      );
      const json = (await res.json()) as {
        error?: string;
        summary?: {
          candidates: number;
          emailed: number;
          pushed: number;
          failed: number;
        };
      };
      if (!res.ok || !json.summary) {
        throw new Error(json.error || 'Failed to send expiry reminders.');
      }
      const { candidates, emailed, pushed, failed } = json.summary;
      setStatusMessage(
        candidates === 0
          ? 'No unnotified Ogabassey Assurance policies expiring within 30 days.'
          : `Sent expiry alerts for ${candidates} policy(s): ${emailed} emailed, ${pushed} push alerts sent${failed > 0 ? `, ${failed} failed` : ''}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to send expiry reminders.'
      );
    } finally {
      setRemindingExpiry(false);
    }
  };

  return (
    <Card className="glass">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-5" />
            Ogabassey Assurance (MyCover.ai)
          </CardTitle>
          <div className="flex items-center gap-2">
            {expiringSoonCount > 0 && (
              <Badge
                variant="outline"
                className="border-amber-300 bg-amber-50 text-amber-800"
              >
                {expiringSoonCount} Expiring Soon
              </Badge>
            )}
            <Badge variant={isTestMode ? 'secondary' : 'default'}>
              {isTestMode ? 'Test Mode' : 'Live Mode'}
            </Badge>
          </div>
        </div>
        <CardDescription>
          Sync existing active MyCover policies into customer accounts, notify
          matched policyholders, and send reminders for policies expiring within
          30 days.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={handleSyncLegacy}
            disabled={syncing || notifying || remindingExpiry}
          >
            {syncing ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-2 size-4" />
            )}
            Sync Active MyCover Policies
          </Button>
          <Button
            variant="secondary"
            onClick={handleNotifyLegacy}
            disabled={syncing || notifying || remindingExpiry}
          >
            {notifying ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <Bell className="mr-2 size-4" />
            )}
            Notify Matched Policyholders
          </Button>
          <Button
            variant="outline"
            onClick={handleRemindExpiring}
            disabled={syncing || notifying || remindingExpiry}
          >
            {remindingExpiry ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <Bell className="mr-2 size-4" />
            )}
            Send Expiry Reminders
          </Button>
        </div>
        {statusMessage && (
          <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
            {statusMessage}
          </p>
        )}
        {errorMessage && (
          <p className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-3 py-2">
            {errorMessage}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
