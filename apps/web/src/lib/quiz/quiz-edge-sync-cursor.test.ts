import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isTrackedPublishedEvent,
  loadDurableCursor,
  resetPublishedEdgeEventsState,
  saveDurableCursor,
  trackPublishedEvent,
} from './quiz-edge-sync-cursor';

describe('quiz-edge-sync-cursor', () => {
  const baseParams = {
    workerUrl: 'https://quiz-edge.example.workers.dev',
    coordinatorSecret: 'coord-secret',
    key: 'auto_publish',
    timeoutMs: 2_000,
  };

  beforeEach(() => {
    resetPublishedEdgeEventsState();
  });

  it('refreshes durable cursor on every sweep, deduplicates unchanged saves, and persists reset to null', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ cursor: 'evt-050' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ cursor: 'evt-075' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      );

    const loaded = await loadDurableCursor({
      ...baseParams,
      fetchImpl: fetchMock,
    });
    expect(loaded).toEqual({ ok: true, cursor: 'evt-050' });

    // Second sweep refreshes from durable storage to observe advances by other workers
    const refreshed = await loadDurableCursor({
      ...baseParams,
      fetchImpl: fetchMock,
    });
    expect(refreshed).toEqual({ ok: true, cursor: 'evt-075' });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Saving same cursor as freshly loaded value is deduplicated
    await saveDurableCursor({
      ...baseParams,
      cursor: 'evt-075',
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Resetting to null persists to durable storage
    await saveDurableCursor({
      ...baseParams,
      cursor: null,
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      JSON.parse(String((fetchMock.mock.calls[2]?.[1] as RequestInit).body))
    ).toEqual({ cursor: null, expectedCursor: 'evt-075' });
  });

  it('returns ok:false without caching null on non-OK responses, network failures, or expired budgets', async () => {
    const nonOkFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('error', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ cursor: 'evt-099' }), { status: 200 })
      );
    expect(
      await loadDurableCursor({ ...baseParams, fetchImpl: nonOkFetch })
    ).toEqual({ ok: false });
    // Subsequent call retries durable GET rather than returning cached null
    expect(
      await loadDurableCursor({ ...baseParams, fetchImpl: nonOkFetch })
    ).toEqual({ ok: true, cursor: 'evt-099' });

    resetPublishedEdgeEventsState();
    const throwingFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('network down');
    });
    expect(
      await loadDurableCursor({ ...baseParams, fetchImpl: throwingFetch })
    ).toEqual({ ok: false });
    await expect(
      saveDurableCursor({
        ...baseParams,
        cursor: 'evt-1',
        fetchImpl: throwingFetch,
      })
    ).resolves.toBeUndefined();

    resetPublishedEdgeEventsState();
    const skippedFetch = vi.fn<typeof fetch>();
    expect(
      await loadDurableCursor({
        ...baseParams,
        timeoutMs: 0,
        fetchImpl: skippedFetch,
      })
    ).toEqual({ ok: false });
    expect(skippedFetch).not.toHaveBeenCalled();
  });

  it('persists durable cursor even when the processing budget is already exhausted', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
    );

    await saveDurableCursor({
      ...baseParams,
      cursor: 'evt-099',
      timeoutMs: -250,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))
    ).toEqual({ cursor: 'evt-099' });
  });

  it('does not cache cursor on non-OK write so subsequent save retries', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('err', { status: 503 }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));

    await saveDurableCursor({
      ...baseParams,
      cursor: 'evt-retry',
      fetchImpl: fetchMock,
    });
    await saveDurableCursor({
      ...baseParams,
      cursor: 'evt-retry',
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('tracks published event IDs and clears them on reset', () => {
    expect(isTrackedPublishedEvent('evt-1')).toBe(false);
    trackPublishedEvent('evt-1');
    expect(isTrackedPublishedEvent('evt-1')).toBe(true);
    resetPublishedEdgeEventsState();
    expect(isTrackedPublishedEvent('evt-1')).toBe(false);
  });
});
