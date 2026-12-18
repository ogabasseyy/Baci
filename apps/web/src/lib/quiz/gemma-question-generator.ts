import {
  getAiChatModel,
  getLlmChatModel,
  getLlmServerBearer,
  getLlmServerUrl,
  getOllamaBaseUrl,
  getOllamaBasicAuth,
} from '@/env';
import { buildLlmBearerAuthHeader } from '@/lib/llm-auth';
import { logger } from '@/lib/logger';
import { buildOllamaBasicAuthHeader } from '@/lib/ollama-auth';
import {
  type GemmaQuestionCompletionMessage,
  requestGemmaQuestionCompletion,
} from '@/lib/quiz/gemma-question-completion';
import {
  buildQuizQuestionPrompt,
  type GenerateQuizQuestionsOptions,
  getQuizQuestionCompletionTokenBudget,
  QUIZ_QUESTION_SYSTEM_PROMPT,
} from '@/lib/quiz/gemma-question-prompt';
import {
  QuizGenerationTimeoutError,
  QuizQuestionGenerationUnavailableError,
} from '@/lib/quiz/quiz-generation-errors';
import {
  createHostedQuizQuestionProviderSignal,
  hasHostedQuizQuestionProvider,
  runQuizQuestionProviderChain,
} from '@/lib/quiz/quiz-question-provider-chain';
import type { GeneratedQuizQuestion } from '@/schemas/quiz';
import { parseGeneratedContent } from './gemma-question-parser';

const TEMPERATURE = 0.35;
const GEMMA_TIMEOUT_MS = 90_000;
const HOSTED_BUDGET_SHARE = 0.7;

export { QuizQuestionGenerationUnavailableError };

/**
 * The SELF-HOSTED transport (our own LLM server, else Ollama). It is now the
 * FALLBACK: the hosted Cerebras Gemma 4 chain is tried first. Returns null when
 * neither is configured, so the caller can decide whether that is fatal — it is
 * only fatal if the hosted chain is also unavailable.
 */
function getSelfHostedTransportConfig() {
  const llmServerUrl = getLlmServerUrl();
  if (llmServerUrl) {
    const llmServerBearer = getLlmServerBearer();
    if (!llmServerBearer || !buildLlmBearerAuthHeader(llmServerBearer)) {
      return null;
    }
    return { llmServerUrl, llmServerBearer, model: getLlmChatModel() };
  }

  const ollamaBaseUrl = getOllamaBaseUrl();
  if (!ollamaBaseUrl) {
    return null;
  }

  const ollamaBasicAuth = getOllamaBasicAuth();
  if (ollamaBasicAuth && !buildOllamaBasicAuthHeader(ollamaBasicAuth)) {
    return null;
  }

  return { model: getAiChatModel(), ollamaBaseUrl, ollamaBasicAuth };
}

/**
 * Generates quiz questions on Gemma 4.
 *
 * Provider order: the HOSTED chain first (Cerebras Gemma 4 → Groq → Gemini →
 * OpenRouter, shared with the AI copilot), then our SELF-HOSTED Gemma server as
 * a last resort.
 * Whatever produces the text, the output is validated by the SAME in-code Zod
 * schema (`parseGeneratedContent` → `generatedQuizQuestionsSchema`), so a
 * provider that returns off-shape JSON is rejected rather than trusted.
 */
export async function generateQuizQuestionsWithGemma(
  input: GenerateQuizQuestionsOptions
): Promise<GeneratedQuizQuestion[]> {
  const hasHostedChain = hasHostedQuizQuestionProvider();
  let selfHostedConfig: ReturnType<typeof getSelfHostedTransportConfig> = null;

  if (!hasHostedChain) {
    selfHostedConfig = getSelfHostedTransportConfig();
    if (!selfHostedConfig) {
      throw new QuizQuestionGenerationUnavailableError();
    }
  }

  const totalTimeoutMs = input.timeoutMs ?? GEMMA_TIMEOUT_MS;
  const abortController = new AbortController();
  const timeoutId = setTimeout(() => abortController.abort(), totalTimeoutMs);
  const userPrompt = buildQuizQuestionPrompt(input);
  const maxOutputTokens = getQuizQuestionCompletionTokenBudget(input);

  try {
    if (hasHostedChain) {
      try {
        const content = await runQuizQuestionProviderChain({
          system: QUIZ_QUESTION_SYSTEM_PROMPT,
          prompt: userPrompt,
          maxOutputTokens,
          temperature: TEMPERATURE,
          abortSignal: createHostedQuizQuestionProviderSignal(
            abortController.signal,
            // Leave a share of the budget for the self-hosted fallback.
            Math.floor(totalTimeoutMs * HOSTED_BUDGET_SHARE)
          ),
          parseContent: parseGeneratedContent,
        });
        return content;
      } catch (error) {
        // The whole hosted chain failed (or produced JSON the schema rejected).
        // If we have no self-hosted server to fall back to, this is terminal.
        // Never swallow the route timeout — retrying against a fired signal
        // would just burn the merchant's remaining budget.
        if (abortController.signal.aborted) {
          throw error;
        }

        try {
          selfHostedConfig = getSelfHostedTransportConfig();
        } catch {
          throw error;
        }
        if (!selfHostedConfig) throw error;

        logger.warn({
          event: 'quiz_question_generation',
          message:
            'Hosted Gemma chain failed; falling back to the self-hosted Gemma server',
        });
      }
    }

    if (!selfHostedConfig) {
      throw new QuizQuestionGenerationUnavailableError();
    }

    const messages: GemmaQuestionCompletionMessage[] = [
      { role: 'system', content: QUIZ_QUESTION_SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ];

    const content = await requestGemmaQuestionCompletion({
      ...selfHostedConfig,
      signal: abortController.signal,
      maxTokens: maxOutputTokens,
      messages,
      temperature: TEMPERATURE,
    });
    return parseGeneratedContent(content);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new QuizGenerationTimeoutError();
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}
