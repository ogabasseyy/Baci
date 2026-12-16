export interface SuperQuizGuideStep {
  readonly description: string;
  readonly step: number;
  readonly title: string;
}

export const SUPERQUIZ_ELIGIBILITY_SUMMARY =
  'Free to enter for players aged 18+ with a free Ogabassey account. No purchase, payment, loyalty points, or paid membership is required.';

export const SUPERQUIZ_HOW_IT_WORKS_STEPS: readonly SuperQuizGuideStep[] = [
  {
    step: 1,
    title: 'Sign in & confirm you are 18+',
    description:
      'Sign in with your free Ogabassey account. Prize quizzes are played in the free Ogabassey app — no purchase necessary.',
  },
  {
    step: 2,
    title: 'Join before the round closes',
    description:
      'Every live round runs on a shared schedule and closes for everyone at the displayed end time, even if you join late.',
  },
  {
    step: 3,
    title: 'Answer fast — taps lock immediately',
    description:
      'Each question has a countdown timer. Your answer locks the moment you tap it, and you cannot go back.',
  },
  {
    step: 4,
    title: 'Top the leaderboard to win',
    description:
      'Winners are ranked strictly by score, shortest completion time, and earliest valid submission — never by a random draw.',
  },
] as const;

export function getSuperQuizOfficialRules(
  timePerQuestionSeconds?: number
): readonly string[] {
  const timerRule =
    typeof timePerQuestionSeconds === 'number' && timePerQuestionSeconds > 0
      ? `You have ${timePerQuestionSeconds} seconds for each question.`
      : 'Each question has a live countdown timer shown on screen before you start.';

  return [
    timerRule,
    'An answer locks as soon as you tap it. You cannot go back.',
    'The quiz closes for everyone at the displayed end time, even if you join late.',
    'Fast, correct answers rank highest. One eligible attempt per player and device.',
    'Entry is free for players aged 18+. No purchase, payment, loyalty points, or paid membership is required.',
    'Winners are ranked by score, shortest completion time, then earliest valid submission. There is no random draw or random tie-breaker.',
  ];
}

export const SUPERQUIZ_FAQ = [
  {
    title: 'When is the next round?',
    description:
      'Sign in and open SuperQuiz to see available rounds, start times and prizes. If no round is listed, check back later. You don’t need to join the Savings Challenge to play.',
  },
  {
    title: 'How do I claim a prize?',
    description:
      'Check the final leaderboard in the app. If you win, make sure your cart is empty. Open your results and tap “Claim your prize”. Check your delivery details and complete checkout before your claim expires.',
  },
] as const;

export const SUPERQUIZ_ENQUIRIES =
  'mailto:support@ogabassey.com?subject=SuperQuiz%20enquiry';
