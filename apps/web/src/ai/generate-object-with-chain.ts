import {
  generateObject,
  generateText,
  type ModelMessage,
  Output,
  type PrepareStepFunction,
  type Schema,
  type StopCondition,
  type ToolSet,
} from 'ai';
import type { ZodType } from 'zod';
import {
  type ChainTokenUsage,
  extractChainUsage,
  logPromptCacheUsage,
  raceWithAbort,
} from './generate-object-with-chain-helpers';
import {
  clearProviderCooldown,
  recordProviderFailure,
} from './provider-cooldown';
import { selectAttemptableProviders } from './select-attemptable-providers';
import {
  type ChainProviderOptions,
  getTextProviderChain,
  type TextProvider,
} from './text-provider-chain';

export type { ChainTokenUsage };

// Generic chain executor for structured (JSON) generation. Uses
// `output: 'no-schema'` (or `Output.json()` when tools are attached) and
// validates in-code with the caller's Zod schema instead of handing providers
// a strict JSON schema — the providers' strict structured-output modes reject
// schemas in incompatible ways (Cerebras rejects string `minLength` and empty
// `{}` sub-schemas, Groq rejects the `propertyNames` emitted by record types),
// while loose JSON mode is universally supported. The in-code safeParse is
// the gate: off-shape JSON counts as a failed attempt and falls through to
// the next provider. Same walk semantics as generate-text-with-chain: one
// attempt per provider, opportunistic providers skipped, any failure falls
// through.

export const ALL_OBJECT_PROVIDERS_FAILED_ERROR_NAME =
  'AllObjectProvidersFailedError';

const DEFAULT_PER_PROVIDER_TIMEOUT_MS = 25_000;

const DEFAULT_PROVIDER_OPTIONS: ChainProviderOptions = {
  google: { thinkingConfig: { thinkingBudget: 0 } },
};

export interface GenerateObjectWithChainOptions<T> {
  /** In-code validation gate applied to each provider's raw JSON. */
  schema: ZodType<T>;
  /** Defaults to the platform text chain; pass the vision chain for image input. */
  chain?: TextProvider[];
  system?: string;
  systemForProvider?: (providerName: string) => string;
  prompt?: string;
  /** Scope the data disclosed to each provider independently. */
  schemaForProvider?: (providerName: string) => Schema<unknown> | undefined;
  promptForProvider?: (providerName: string) => string;
  messages?: ModelMessage[];
  /** Optional read-only tools for multi-step structured generation via `generateText` + `Output.json()`. */
  tools?: ToolSet;
  /** Creates isolated tool callbacks for each provider attempt. */
  createToolsForAttempt?: (providerName: string) => ToolSet;
  stopWhen?: StopCondition<ToolSet> | StopCondition<ToolSet>[];
  prepareStep?: PrepareStepFunction<ToolSet>;
  temperature?: number;
  maxOutputTokens?: number;
  perProviderTimeoutMs?: number;
  /** Let the final provider spend unused time, still bounded by overallTimeoutMs. */
  shareRemainingTimeWithLastProvider?: boolean;
  /**
   * Total wall-clock budget for the ENTIRE walk. Each attempt is capped to the
   * time left, and the walk stops (throwing exhaustion) once it elapses instead
   * of starting another provider — so a slow provider can't consume a route's
   * whole `maxDuration` and starve the caller's fallback. Omit for no cap.
   */
  overallTimeoutMs?: number;
  abortSignal?: AbortSignal;
  providerOptions?: ChainProviderOptions;
  /**
   * Extra semantic gate run after schema validation, with access to the raw
   * pre-parse JSON (schema defaults can mask missing fields — see the builder
   * chain's missing-`content` lesson). Return an error string to reject the
   * attempt and fall through; return null to accept.
   */
  validate?: (parsed: T, raw: unknown, providerName: string) => string | null;
  onProviderAttempt?: (providerName: string) => void;
  onUsage?: (providerName: string, usage: ChainTokenUsage) => void;
  onProviderError?: (
    providerName: string,
    error: unknown,
    isLastProvider: boolean
  ) => void;
}

export interface ChainObjectResult<T> {
  object: T;
  /** Which provider served the completion, e.g. "cerebras:gemma-4-31b". */
  providerName: string;
  /** Token usage reported by the provider, including prompt-cache hits. */
  usage?: ChainTokenUsage;
}

function buildExhaustionError(failures: string[]): Error {
  const error = new Error(
    `all object providers failed: ${failures.join(' | ')}`
  );
  error.name = ALL_OBJECT_PROVIDERS_FAILED_ERROR_NAME;
  return error;
}

export async function generateObjectWithChain<T>(
  options: GenerateObjectWithChainOptions<T>
): Promise<ChainObjectResult<T>> {
  const chain = selectAttemptableProviders(
    options.chain ?? getTextProviderChain()
  );
  if (chain.length === 0) {
    throw buildExhaustionError(['no providers configured']);
  }

  const timeoutMs =
    options.perProviderTimeoutMs ?? DEFAULT_PER_PROVIDER_TIMEOUT_MS;
  const overallDeadline =
    options.overallTimeoutMs != null
      ? Date.now() + options.overallTimeoutMs
      : null;
  const failures: string[] = [];

  for (let i = 0; i < chain.length; i++) {
    const provider = chain[i];
    const isLastProvider = i === chain.length - 1;

    if (options.abortSignal?.aborted) {
      throw buildExhaustionError([...failures, 'request aborted']);
    }

    // Stop before starting a provider we don't have time to finish, so the
    // caller's fallback runs inside the route deadline.
    const remainingMs = overallDeadline ? overallDeadline - Date.now() : null;
    if (remainingMs != null && remainingMs <= 0) {
      throw buildExhaustionError([...failures, 'overall deadline exceeded']);
    }
    const attemptTimeoutMs =
      remainingMs == null
        ? timeoutMs
        : isLastProvider && options.shareRemainingTimeWithLastProvider
          ? remainingMs
          : Math.min(timeoutMs, remainingMs);

    options.onProviderAttempt?.(provider.name);
    try {
      const timeoutSignal = AbortSignal.timeout(attemptTimeoutMs);
      const abortSignal = options.abortSignal
        ? AbortSignal.any([options.abortSignal, timeoutSignal])
        : timeoutSignal;
      const tools = options.createToolsForAttempt
        ? options.createToolsForAttempt(provider.name)
        : options.tools;
      const providerOptions =
        options.providerOptions ?? DEFAULT_PROVIDER_OPTIONS;

      let raw: unknown;
      let usage: ChainTokenUsage | undefined;
      if (tools) {
        const result = await raceWithAbort(
          generateText({
            model: provider.model,
            output: Output.json(),
            system:
              options.systemForProvider?.(provider.name) ?? options.system,
            ...(options.messages
              ? { messages: options.messages }
              : {
                  prompt:
                    options.promptForProvider?.(provider.name) ??
                    options.prompt ??
                    '',
                }),
            tools,
            ...(options.stopWhen ? { stopWhen: options.stopWhen } : {}),
            ...(options.prepareStep
              ? { prepareStep: options.prepareStep }
              : {}),
            temperature: options.temperature,
            maxOutputTokens: options.maxOutputTokens,
            abortSignal,
            maxRetries: 0,
            providerOptions,
          }),
          abortSignal
        );
        raw = result.output;
        usage = extractChainUsage(
          result.totalUsage ?? result.usage,
          Array.isArray(result.steps) ? result.steps.length : undefined
        );
      } else {
        const nativeSchema = options.schemaForProvider?.(provider.name);
        const request = {
          model: provider.model,
          system: options.systemForProvider?.(provider.name) ?? options.system,
          ...(options.messages
            ? { messages: options.messages }
            : {
                prompt:
                  options.promptForProvider?.(provider.name) ??
                  options.prompt ??
                  '',
              }),
          temperature: options.temperature,
          maxOutputTokens: options.maxOutputTokens,
          abortSignal,
          maxRetries: 0,
          providerOptions,
        };
        const result = nativeSchema
          ? await generateObject({
              ...request,
              output: 'object',
              schema: nativeSchema,
            })
          : await generateObject({ ...request, output: 'no-schema' });
        raw = result.object;
        usage = extractChainUsage(result.usage, 1);
      }

      if (usage) {
        options.onUsage?.(provider.name, usage);
        logPromptCacheUsage({
          providerName: provider.name,
          providerOptions,
          usage,
        });
      }

      const parsed = options.schema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(
          `response JSON failed validation: ${
            parsed.error.issues[0]?.message ?? 'unknown shape'
          }`
        );
      }

      const semanticError =
        options.validate?.(parsed.data, raw, provider.name) ?? null;
      if (semanticError) {
        throw new Error(`response JSON rejected: ${semanticError}`);
      }

      clearProviderCooldown(provider.name);
      return {
        object: parsed.data,
        providerName: provider.name,
        ...(usage ? { usage } : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${provider.name}: ${message.slice(0, 200)}`);
      recordProviderFailure(provider.name, error);
      options.onProviderError?.(provider.name, error, isLastProvider);
    }
  }

  throw buildExhaustionError(failures);
}
