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

  it('loads durable cursor once, caches it locally, and persists reset to null', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ cursor: 'evt-050' }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      );

    const loaded = await loadDurableCursor({
      ...baseParams,
      fetchImpl: fetchMock,
    });
    expect(loaded).toBe('evt-050');

    // Second read hits cache without another GET
    const cached = await loadDurableCursor({
      ...baseParams,
      fetchImpl: fetchMock,
    });
    expect(cached).toBe('evt-050');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Saving same cursor is deduplicated
    await saveDurableCursor({
      ...baseParams,
      cursor: 'evt-050',
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Resetting to null persists to durable storage because loaded value was cached
    await saveDurableCursor({
      ...baseParams,
      cursor: null,
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body))
    ).toEqual({ cursor: null });
  });

  it('handles non-OK responses, network failures, and expired timeout budgets gracefully', async () => {
    const nonOkFetch = vi.fn<typeof fetch>(
      async () => new Response('error', { status: 503 })
    );
    expect(
      await loadDurableCursor({ ...baseParams, fetchImpl: nonOkFetch })
    ).toBeNull();

    resetPublishedEdgeEventsState();
    const throwingFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('network down');
    });
    expect(
      await loadDurableCursor({ ...baseParams, fetchImpl: throwingFetch })
    ).toBeNull();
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
    ).toBeNull();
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

  it('tracks published event IDs and clears them on reset', () => {
    expect(isTrackedPublishedEvent('evt-1')).toBe(false);
    trackPublishedEvent('evt-1');
    expect(isTrackedPublishedEvent('evt-1')).toBe(true);
    resetPublishedEdgeEventsState();
    expect(isTrackedPublishedEvent('evt-1')).toBe(false);
  });
});
