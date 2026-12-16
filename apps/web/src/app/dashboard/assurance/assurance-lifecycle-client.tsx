'use client';

import { RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { fetchWithCsrf } from '@/lib/api-client';
import type {
  AssuranceLifecycleKpis,
  AssuranceLifecycleRow,
} from '@/services/assurance-lifecycle-types';
import {
  type AssuranceFilterKey,
  AssuranceKpiCards,
} from './assurance-kpi-cards';
import { AssuranceLifecycleTable } from './assurance-lifecycle-table';

const EMPTY_KPIS: AssuranceLifecycleKpis = {
  needsActivation: 0,
  pendingInspection: 0,
  activeClaims: 0,
  expiringSoon: 0,
  activePolicies: 0,
  inTransit: 0,
  needsAttention: 0,
};

export function AssuranceLifecycleClient() {
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [isTestMode, setIsTestMode] = useState(false);
  const [kpis, setKpis] = useState<AssuranceLifecycleKpis>(EMPTY_KPIS);
  const [rows, setRows] = useState<AssuranceLifecycleRow[]>([]);
  const [filter, setFilter] = useState<AssuranceFilterKey>('all');
  const [search, setSearch] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadSnapshot = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/dashboard/insurance/lifecycle');
      const json = (await res.json()) as {
        error?: string;
        isTestMode?: boolean;
        kpis?: AssuranceLifecycleKpis;
        rows?: AssuranceLifecycleRow[];
      };
      if (!res.ok || !json.kpis || !json.rows) {
        throw new Error(json.error || 'Failed to load Assurance lifecycle.');
      }
      setIsTestMode(Boolean(json.isTestMode));
      setKpis(json.kpis);
      setRows(json.rows);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load lifecycle data.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function loadInitial() {
      try {
        const res = await fetch('/api/dashboard/insurance/lifecycle');
        const json = (await res.json()) as {
          error?: string;
          isTestMode?: boolean;
          kpis?: AssuranceLifecycleKpis;
          rows?: AssuranceLifecycleRow[];
        };
        if (ignore) return;
        if (!res.ok || !json.kpis || !json.rows) {
          throw new Error(json.error || 'Failed to load Assurance lifecycle.');
        }
        setIsTestMode(Boolean(json.isTestMode));
        setKpis(json.kpis);
        setRows(json.rows);
      } catch (err) {
        if (!ignore) {
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Unable to load lifecycle data.'
          );
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    void loadInitial();
    return () => {
      ignore = true;
    };
  }, []);

  const handleSyncNow = async () => {
    setSyncing(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetchWithCsrf('/api/dashboard/insurance/sync-legacy', {
        method: 'POST',
      });
      const json = (await res.json()) as {
        error?: string;
        summary?: { fetched: number; imported: number; updated: number };
      };
      if (!res.ok || !json.summary) {
        throw new Error(json.error || 'Sync failed.');
      }
      setStatusMessage(
        `Synced ${json.summary.fetched} active policy(s): ${json.summary.imported} imported, ${json.summary.updated} updated.`
      );
      await loadSnapshot();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSendReminder = async (row: AssuranceLifecycleRow) => {
    const payload =
      row.stage === 'needs_activation' && row.orderId && row.orderItemId
        ? {
            kind: 'activation' as const,
            orderId: row.orderId,
            orderItemId: row.orderItemId,
          }
        : row.policyId
          ? {
              kind:
                row.stage === 'expiring_soon'
                  ? ('expiry' as const)
                  : ('inspection' as const),
              policyId: row.policyId,
            }
          : null;
    if (!payload) return;

    setSendingKey(row.rowKey);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const res = await fetchWithCsrf('/api/dashboard/insurance/reminders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        error?: string;
        sent?: boolean;
        channel?: string;
      };
      if (!res.ok) throw new Error(json.error || 'Unable to send reminder.');
      setStatusMessage(
        json.sent
          ? `Sent ${payload.kind} reminder to ${row.customerName} (${json.channel}).`
          : `Could not deliver ${payload.kind} reminder — check customer email/push availability.`
      );
      await loadSnapshot();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to send reminder.'
      );
    } finally {
      setSendingKey(null);
    }
  };

  const normalizedQuery = search.trim().toLowerCase();
  const visibleRows = rows.filter((row) => {
    const matchesFilter =
      filter === 'all' ||
      (filter === 'active_protected'
        ? row.policyStatus === 'active' || row.policyStatus === 'claimed'
        : row.stage === filter ||
          (filter === 'needs_attention' && row.edgeFlags.length > 0));
    if (!matchesFilter) return false;
    if (!normalizedQuery) return true;
    return [
      row.customerName,
      row.customerEmail,
      row.orderNumber,
      row.policyNumber,
      row.deviceLabel,
    ]
      .filter(Boolean)
      .some((field) => String(field).toLowerCase().includes(normalizedQuery));
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-6 text-primary" />
            <h1 className="text-2xl font-bold text-foreground">
              Ogabassey Assurance Lifecycle
            </h1>
            <Badge variant={isTestMode ? 'secondary' : 'default'}>
              {isTestMode ? 'Test Mode' : 'Live Mode'}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Track unactivated orders, video verifications, claims, and upcoming
            renewals with automated daily reminders.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={syncing || loading}
          onClick={handleSyncNow}
        >
          <RefreshCw
            className={`mr-2 size-4 ${syncing ? 'animate-spin' : ''}`}
          />
          {syncing ? 'Syncing MyCover...' : 'Sync MyCover Now'}
        </Button>
      </header>

      <AssuranceKpiCards
        kpis={kpis}
        activeFilter={filter}
        onSelectFilter={setFilter}
      />

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Search Assurance records"
          placeholder="Search customer, order #, policy #, or device..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>

      {statusMessage && (
        <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-foreground">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {errorMessage}
        </p>
      )}

      {loading ? (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Loading Assurance lifecycle...
        </div>
      ) : (
        <AssuranceLifecycleTable
          rows={visibleRows}
          sendingKey={sendingKey}
          onSendReminder={handleSendReminder}
        />
      )}
    </div>
  );
}
