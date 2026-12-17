import { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import {
  beginJumiaCachedHistoryPage,
  type JumiaCachedHistoryPageRequest,
  type JumiaCachedHistoryPageState,
  resetJumiaCachedHistoryPages,
  settleJumiaCachedHistoryPage,
} from './jumia-cached-history-page-state';
import { readJumiaCachedHistoryPage } from './jumia-cached-history-read';

type Scope = JumiaCachedHistoryPageState['scope'];
type Section = JumiaCachedHistoryPageRequest['section'];
type Pages = JumiaCachedHistoryPageState | null;

function beginPage(state: JumiaCachedHistoryPageState, section: Section) {
  const stream = state[section];
  if (stream.pending) return state;
  return (
    beginJumiaCachedHistoryPage(state, section, stream.nextCursor ?? null)
      ?.state ?? state
  );
}

function beginHistory(scope: Scope) {
  return beginPage(
    beginPage(resetJumiaCachedHistoryPages(scope), 'items'),
    'feeds'
  );
}

function usePendingHistoryPage(
  request: JumiaCachedHistoryPageRequest | null | undefined,
  setPages: Dispatch<SetStateAction<Pages>>
) {
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    void readJumiaCachedHistoryPage(request, controller.signal).then(
      (outcome) => {
        if (controller.signal.aborted) return;
        setPages((current) => {
          if (current?.[request.section].pending !== request) return current;
          if (outcome.kind === 'scope-unavailable') return null;
          return settleJumiaCachedHistoryPage(current, request, outcome);
        });
      }
    );
    return () => controller.abort();
  }, [request, setPages]);
}

/** Mount under a key that changes whenever either selected ID changes. */
export function useJumiaCachedHistoryPages(scope: Scope) {
  const [pages, setPages] = useState<Pages>(() => beginHistory(scope));
  usePendingHistoryPage(pages?.items.pending, setPages);
  usePendingHistoryPage(pages?.feeds.pending, setPages);

  return {
    pages,
    load(section: Section) {
      setPages((current) => current && beginPage(current, section));
    },
    retry() {
      setPages((current) => current ?? beginHistory(scope));
    },
  };
}
