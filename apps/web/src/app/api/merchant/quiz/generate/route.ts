import { type NextRequest, NextResponse } from 'next/server';
import { generateQuizQuestionsWithGemma } from '@/lib/quiz/gemma-question-generator';
import { classifyQuizGenerationError } from '@/lib/quiz/quiz-generation-errors';
import {
  generateQuizQuestionsInBatches,
  type QuizMissingReason,
} from '@/lib/quiz/quiz-question-batches';
import {
  type GeneratedQuizQuestion,
  merchantQuizGenerationRequestSchema,
} from '@/schemas/quiz';
import {
  authorizeMerchantQuizRequest,
  createSlotRows,
  createVariantRows,
  isQuizDraftEvent,
  type MerchantAuthContext,
  slugifyTitle,
} from './quiz-generate-helpers';
import { resolveQuizProductContext } from './quiz-generation-facts-lookup';
import { resolveQuizPrizeSelection } from './quiz-prize-selection';

export const maxDuration = 120;

async function handleGeneration(
  context: MerchantAuthContext,
  body: unknown
): Promise<NextResponse> {
  const parsed = merchantQuizGenerationRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid input', code: 'INVALID_INPUT' },
      { status: 400 }
    );
  }

  const prizeProduct = await resolveQuizPrizeSelection(
    context.supabase,
    context.merchantId,
    parsed.data
  );
  if (!prizeProduct) {
    return NextResponse.json(
      {
        code: 'INVALID_PRIZE_PRODUCT',
        error: 'Select an active Ogabassey product as the quiz prize',
      },
      { status: 400 }
    );
  }

  const customQuestions: GeneratedQuizQuestion[] = (
    parsed.data.customQuestions ?? []
  ).map((item) => ({
    correctOptionId: item.correctOptionId,
    difficulty: parsed.data.difficulty,
    explanation: item.explanation ?? 'Brand-approved question.',
    options: item.options,
    prompt: item.prompt,
    topic:
      item.topic ?? (parsed.data.title.slice(0, 80).trim() || 'Brand question'),
  }));

  let aiQuestions: GeneratedQuizQuestion[] = [];
  let missingCount = 0;
  let missingReason: QuizMissingReason | undefined;
  if (parsed.data.topics.length > 0) {
    const productContext = await resolveQuizProductContext(
      context.supabase,
      context.merchantId,
      parsed.data,
      { name: prizeProduct.name, productId: prizeProduct.productId }
    );
    try {
      const generated = await generateQuizQuestionsInBatches(
        {
          difficulty: parsed.data.difficulty,
          merchantName: context.merchantDisplayName,
          ...(productContext ? { productContext } : {}),
          questionCountPerTopic: parsed.data.questionCountPerTopic,
          topics: parsed.data.topics,
        },
        { generate: generateQuizQuestionsWithGemma }
      );
      aiQuestions = generated.questions;
      missingCount = generated.missingCount;
      missingReason = generated.missingReason;
    } catch (error) {
      const failure = classifyQuizGenerationError(error);
      return NextResponse.json(
        { code: failure.code, error: failure.error },
        { status: failure.status }
      );
    }
  }

  const questions = [...customQuestions, ...aiQuestions];

  const slots = createSlotRows(questions);
  const variantRows = createVariantRows(questions, slots);
  const { data: event, error: eventError } = await context.supabase
    .rpc('create_merchant_quiz_draft', {
      p_merchant_id: context.merchantId,
      p_settings: {
        ...(parsed.data.audioTitle
          ? { audio_title: parsed.data.audioTitle }
          : {}),
        ...(parsed.data.audioUrl ? { audio_url: parsed.data.audioUrl } : {}),
        prize_name: prizeProduct.name,
        prize_condition: prizeProduct.condition,
        prize_product_id: prizeProduct.productId,
        prize_product_image_url: prizeProduct.imageUrl,
        prize_product_name: prizeProduct.name,
        prize_variant_id: prizeProduct.variantId,
        quiz_mode: parsed.data.mode,
        ...(parsed.data.sponsorLogoUrl
          ? { sponsor_logo_url: parsed.data.sponsorLogoUrl }
          : {}),
        ...(parsed.data.sponsorName
          ? { sponsor_name: parsed.data.sponsorName }
          : {}),
        ...(parsed.data.sponsorProductSlug
          ? { sponsor_product_slug: parsed.data.sponsorProductSlug }
          : {}),
        ...(parsed.data.sponsorTagline
          ? { sponsor_tagline: parsed.data.sponsorTagline }
          : {}),
        ...(parsed.data.studyNotes?.length
          ? { study_notes: parsed.data.studyNotes }
          : {}),
        time_limit_seconds: parsed.data.timeLimitSeconds,
        ...(parsed.data.timerMode ? { timer_mode: parsed.data.timerMode } : {}),
      },
      p_slug: slugifyTitle(parsed.data.title),
      p_slots: slots,
      p_title: parsed.data.title,
      p_variants: variantRows,
    })
    .single();

  if (eventError || !isQuizDraftEvent(event)) {
    return NextResponse.json(
      { error: 'Failed to create quiz draft' },
      { status: 500 }
    );
  }

  // Generation always yields a DRAFT and returns the AI-marked answer key so the
  // admin can review it before deliberately opening the event via the separate
  // POST /api/merchant/quiz/activate route (kept off this expensive-generation
  // rate-limit bucket).
  return NextResponse.json(
    {
      event,
      ...(missingCount > 0 ? { missingCount, missingReason } : {}),
      questions,
    },
    { status: 201 }
  );
}

export async function POST(request: NextRequest) {
  const context = await authorizeMerchantQuizRequest(request);
  if (context instanceof NextResponse) {
    return context;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  return handleGeneration(context, body);
}
