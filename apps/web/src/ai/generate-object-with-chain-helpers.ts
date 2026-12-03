export interface ChainTokenUsage {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  steps?: number;
}

export function readPromptCacheKey(
  providerOptions: Record<string, unknown> | undefined
): string | undefined {
  const openai = providerOptions?.openai;
  if (!openai || typeof openai !== 'object') return undefined;
  const key = (openai as { promptCacheKey?: unknown }).promptCacheKey;
  return typeof key === 'string' && key.length > 0 ? key : undefined;
}

export function extractChainUsage(
  rawUsage: unknown,
  steps?: number
): ChainTokenUsage | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return undefined;
  const usage = rawUsage as {
    inputTokens?: unknown;
    outputTokens?: unknown;
    inputTokenDetails?: { cacheReadTokens?: unknown } | null;
  };
  const inputTokens =
    typeof usage.inputTokens === 'number' ? usage.inputTokens : undefined;
  const cachedInputTokens =
    typeof usage.inputTokenDetails?.cacheReadTokens === 'number'
      ? usage.inputTokenDetails.cacheReadTokens
      : undefined;
  const outputTokens =
    typeof usage.outputTokens === 'number' ? usage.outputTokens : undefined;
  if (
    inputTokens === undefined &&
    cachedInputTokens === undefined &&
    outputTokens === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(steps !== undefined ? { steps } : {}),
  };
}

export function logPromptCacheUsage(input: {
  providerName: string;
  providerOptions: Record<string, unknown> | undefined;
  usage: ChainTokenUsage;
}): void {
  const promptCacheKey = readPromptCacheKey(input.providerOptions);
  if (!promptCacheKey) return;
  const { usage } = input;
  const cacheHitRate =
    usage.inputTokens &&
    usage.inputTokens > 0 &&
    usage.cachedInputTokens !== undefined
      ? Number((usage.cachedInputTokens / usage.inputTokens).toFixed(3))
      : undefined;
  console.info(
    'ai_chain_usage',
    JSON.stringify({
      provider: input.providerName,
      promptCacheKey,
      ...usage,
      ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
    })
  );
}

export function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error('operation aborted'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason ?? new Error('operation aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}
