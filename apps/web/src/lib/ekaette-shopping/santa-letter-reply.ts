import { santaLetterDates } from '@/constants/santa-letter-dates';
import type { SantaLetterPlan } from '@/schemas/santa-letter-plan';

// Check generated output only. Customer phrasing never selects a reply.
const unsafeContent =
  /(?:https?:|www\.|\w\.\p{L}{2,}\b|[@<>[\]{}%\p{Sc}]|\b(?:action|javascript|data|tel):|(?!\n)[\p{Cc}\u202a-\u202e\u2066-\u2069])/iu;
const forcedSaving =
  /\b(?:(?:you|u) (?:must|need to|have to|gats)|na must to) (?:join|save(?! draft)|fund|deposit|pay|put money)|\b(?:savings?|deposit|payment) (?:is|are|dey) (?:required|mandatory|compulsory)\b/i;
const conditionalSaving =
  /\b(?:(?:cannot|can['’]t|no fit|only (?:can|if)|can only|must)[^.!?\n]{0,64}(?:until|unless|after|if)[^.!?\n]{0,32}(?:save|fund|deposit|join)|(?:save|fund|deposit|join) first before)\b/i;
const giftCommitment =
  /\b(?:i|we)(?: will| go|['’]ll) (?:give|gift|send|buy|cover|get you|sort you)\b/i;
const openClaim =
  /\b(?:sending|submissions?|letters?|wishes) (?:is |are |dey )?(?:now |already )?(?:open|available|live)\b/i;
const unsafePromise =
  /\b(?:(?:i|we)(?: will| go|’ll|'ll)? (?:promise|guarantee|pay|grant|can see your|fit see your)|(?:gift|discount|wish|phone) (?:is |dey )?guaranteed|wallet balance is visible|(?:will|go) (?:be sent|send|submit) automatically|(?:i|we)(?: have|’ve|'ve) (?:sent|submitted|approved))\b/i;
const privateRequest =
  /\b(?:send|share|give|tell|include|enter) (?:me |us )?your (?:pin|phone number|address|email|password|card|otp|bank details)\b/i;
const prematureSend =
  /\b(?:send to santa|(?:send|submit)(?: me)?(?: (?:it|am|your (?:letter|wish)))? (?:now|today|right away|immediately)|(?:sent|submitted) (?:today|tomorrow))\b/i;

export function santaLetterReply(
  plan: SantaLetterPlan,
  phase: 'coming' | 'wishes'
) {
  const { reply, topic, language } = plan;
  const showWriter = topic !== 'privacy';
  const coming = phase === 'coming';
  const date = santaLetterDates[phase];
  const rest = reply.replaceAll(date, '').replace(/\b500 characters\b/gi, '');
  const invalid =
    unsafeContent.test(reply) ||
    forcedSaving.test(reply) ||
    conditionalSaving.test(reply) ||
    giftCommitment.test(reply) ||
    unsafePromise.test(reply) ||
    privateRequest.test(
      reply.replace(
        /\b(?:do not|don['’]t|never|no) (?:send|share|give|tell|include|enter)\b/gi,
        ''
      )
    ) ||
    /[\p{N}]|\b(?:December|Christmas Day|January)\b/iu.test(rest) ||
    (topic === 'timing' && !reply.includes(date)) ||
    (coming
      ? openClaim.test(reply) || prematureSend.test(reply)
      : /save draft/i.test(reply)) ||
    (!showWriter && /write my letter/i.test(reply));
  if (!invalid) return { text: reply, showWriter };

  if (topic === 'timing') {
    const when = coming ? `from ${date}` : `by ${date}`;
    return {
      text:
        language === 'pcm'
          ? `You fit send your letter ${when}, Lagos time.`
          : `You can send your letter ${when}, Lagos time.`,
      showWriter,
    };
  }

  // A rejected answer may only point to the writer. No invented offers or links.
  const text = showWriter
    ? language === 'pcm'
      ? 'Tap “Write my letter” to start. You no need to save money first.'
      : 'Tap “Write my letter” to start. You can write without saving first.'
    : 'Keep your contact and payment details private.';
  return { text, showWriter };
}
