import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const generateTextMock = vi.hoisted(() => vi.fn());
const getCopilotTextProviderChainMock = vi.hoisted(() => vi.fn());
const getOgabasseyPreferredProvidersMock = vi.hoisted(() => vi.fn());
const MOCK_PROVIDER_OPTIONS = vi.hoisted(() => ({
  openai: { reasoningEffort: 'none', store: false, service_tier: 'default' },
}));

vi.mock('ai', () => ({
  generateText: generateTextMock,
  Output: { object: (options: unknown) => ({ kind: 'object', options }) },
}));
vi.mock('@/ai/copilot-provider-chain', () => ({
  getCopilotTextProviderChain: getCopilotTextProviderChainMock,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  getOgabasseyPreferredProviders: getOgabasseyPreferredProvidersMock,
  OGABASSEY_MODEL_PROVIDER_OPTIONS: MOCK_PROVIDER_OPTIONS,
  buildOgabasseyModelProviderOptions: () => MOCK_PROVIDER_OPTIONS,
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const OPENAI_LUNA = { name: 'openai:gpt-6-luna', model: 'openai-luna-model' };
const CEREBRAS = { name: 'cerebras:gemma-4-31b', model: 'cerebras-model' };
const GROQ = { name: 'groq:openai/gpt-oss-120b', model: 'groq-model' };

function runOptions(overrides: Partial<{ abortSignal: AbortSignal }> = {}) {
  return {
    system: 'system prompt',
    prompt: 'user prompt',
    maxOutputTokens: 2400,
    temperature: 0.35,
    abortSignal: new AbortController().signal,
    parseContent: (content: string) => content,
    ...overrides,
  };
}

describe('quiz question provider chain preferred providers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CEREBRAS_API_KEY', 'cerebras-key');
    getOgabasseyPreferredProvidersMock.mockReturnValue([]);
    getCopilotTextProviderChainMock.mockReturnValue([CEREBRAS, GROQ]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('runs openai:gpt-6-luna first when configured and passes Ogabassey provider options', async () => {
    getOgabasseyPreferredProvidersMock.mockReturnValue([OPENAI_LUNA]);
    generateTextMock.mockResolvedValueOnce({ text: '{"questions":[]}' });

    const { runQuizQuestionProviderChain } = await import(
      './quiz-question-provider-chain'
    );
    const { logger } = await import('@/lib/logger');
    const content = await runQuizQuestionProviderChain(runOptions());

    expect(content).toBe('{"questions":[]}');
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(generateTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: OPENAI_LUNA.model,
        output: expect.objectContaining({ kind: 'object' }),
        providerOptions: MOCK_PROVIDER_OPTIONS,
      })
    );
    expect(logger.info).toHaveBeenCalledWith({
      event: 'quiz_question_generation',
      message: 'Quiz question provider succeeded',
      provider: OPENAI_LUNA.name,
    });
  });

  it('falls back from openai:gpt-6-luna to the platform chain on error', async () => {
    getOgabasseyPreferredProvidersMock.mockReturnValue([OPENAI_LUNA]);
    generateTextMock
      .mockRejectedValueOnce(new Error('openai 503'))
      .mockResolvedValueOnce({ text: '{"questions":[{}]}' });

    const { runQuizQuestionProviderChain } = await import(
      './quiz-question-provider-chain'
    );
    const content = await runQuizQuestionProviderChain(runOptions());

    expect(content).toBe('{"questions":[{}]}');
    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(generateTextMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ model: OPENAI_LUNA.model })
    );
    expect(generateTextMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ model: CEREBRAS.model })
    );
  });

  it('reports a structured-output failure as invalid output, not a provider error', async () => {
    getOgabasseyPreferredProvidersMock.mockReturnValue([OPENAI_LUNA]);
    getCopilotTextProviderChainMock.mockReturnValue([]);
    const sdkError = new Error('No object generated');
    sdkError.name = 'AI_NoObjectGeneratedError';
    generateTextMock.mockRejectedValueOnce(sdkError);

    const { runQuizQuestionProviderChain } = await import(
      './quiz-question-provider-chain'
    );
    const { QuizGenerationInvalidOutputError } = await import(
      './quiz-generation-errors'
    );

    await expect(
      runQuizQuestionProviderChain(runOptions())
    ).rejects.toBeInstanceOf(QuizGenerationInvalidOutputError);
  });
});
