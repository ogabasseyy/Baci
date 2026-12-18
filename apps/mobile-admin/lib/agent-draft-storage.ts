const DRAFT_STORAGE_PREFIX = 'baci-merchant-agent-draft:';

export interface PersistedAgentDraftState<TResult> {
  idempotencyKey: string;
  submittedPayload?: string;
  result?: TResult;
}

export interface AgentDraftStorageBackend {
  getString: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
  getAllKeys: () => string[];
}

const memoryStore = new Map<string, string>();
let persistentBackend: AgentDraftStorageBackend | null = null;

export function registerAgentDraftStorageBackend(
  backend: AgentDraftStorageBackend | null
): void {
  persistentBackend = backend;
}

function buildKey(merchantId: string, draftKey: string): string {
  return `${DRAFT_STORAGE_PREFIX}${merchantId}:${draftKey}`;
}

export function loadOrCreateAgentDraftState<TResult>(
  merchantId: string,
  draftKey: string,
  createIdempotencyKey: () => string
): PersistedAgentDraftState<TResult> {
  const storageKey = buildKey(merchantId, draftKey);
  try {
    const raw =
      memoryStore.get(storageKey) ?? persistentBackend?.getString(storageKey);
    if (raw) {
      memoryStore.set(storageKey, raw);
      const parsed = JSON.parse(raw) as PersistedAgentDraftState<TResult>;
      if (
        parsed &&
        typeof parsed.idempotencyKey === 'string' &&
        parsed.idempotencyKey.length > 0
      ) {
        return parsed;
      }
    }
  } catch {
    // Fall through to fresh state on corrupt entry
  }

  const initial: PersistedAgentDraftState<TResult> = {
    idempotencyKey: createIdempotencyKey(),
  };
  saveAgentDraftState(merchantId, draftKey, initial);
  return initial;
}

export function saveAgentDraftState<TResult>(
  merchantId: string,
  draftKey: string,
  state: PersistedAgentDraftState<TResult>
): void {
  const storageKey = buildKey(merchantId, draftKey);
  const serialized = JSON.stringify(state);
  memoryStore.set(storageKey, serialized);
  try {
    persistentBackend?.set(storageKey, serialized);
  } catch {
    // Non-fatal persistence failure
  }
}

export function clearPersistedAgentDrafts(): void {
  memoryStore.clear();
  try {
    if (!persistentBackend) return;
    for (const key of persistentBackend.getAllKeys()) {
      if (key.startsWith(DRAFT_STORAGE_PREFIX)) {
        persistentBackend.remove(key);
      }
    }
  } catch {
    // Non-fatal cleanup failure
  }
}
