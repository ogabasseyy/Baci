import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';

const budgetQuestion = 'How much would you like to spend?';
const criteria = {
  endurance:
    'Compare how long each lasts between charges doing what you actually do. A larger battery can still drain faster under heavy use.',
  battery:
    'I’d compare time between charges doing your usual tasks. If either phone is used, battery wear can change which one lasts longer.',
  video:
    'For long shoots, check how long you can keep recording outside before heat dims the screen or stops the camera.',
  camera:
    'I’d compare unedited shots in the light you usually have. Fine detail in daylight can hide blur indoors.',
  motion:
    'For moving subjects, compare how many shots stay sharp indoors. A sharp still photo won’t tell you that.',
  optics:
    'Compare shots at the distance you actually use. Cropping a wide shot can lose detail at a distance.',
  sustained:
    'I’d check performance after a long session. A device that starts faster can slow down more as it heats up.',
  performance:
    'Try the heaviest task you do regularly and see whether it stays responsive with your other apps open.',
  display:
    'Compare readability where you work. A crisp display indoors can be difficult to see outside.',
  screen:
    'Check reflections and sustained brightness in daylight if you work outdoors.',
  storage:
    'Start with how much space you use now and leave room for the files you’ll keep offline.',
  expandable_storage:
    'Check which files can move to a memory card. Apps may still need internal space.',
  price:
    'Compare the total cost for the same condition and storage, including any accessories you need to buy separately.',
  stock:
    'If timing matters, check availability for the exact configuration before deciding.',
  sim: 'Check whether both lines can stay active with your networks and whether either line needs an eSIM.',
  water_resistance:
    'If either device has been repaired, the original seals may no longer offer the same protection.',
  compatibility:
    'Check the exact application or accessory you rely on before paying for extra features.',
  specs:
    'Start with the task that slows you down most. That’s where an upgrade should make a noticeable difference.',
};
const questions = {
  candidates: 'Which models are you deciding between?',
  budget: budgetQuestion,
  use: 'What will you use it for most often?',
  priority: 'What would you least want to compromise on?',
};
const renderedQuestions = new Set(
  Object.values(questions).flatMap((q) => [
    q,
    ...Object.values(criteria).map((advice) => `${advice} ${q}`),
  ])
);
export function isRenderedGuidance(content: string) {
  return renderedQuestions.has(content.trim());
}
const budgetPrompts = new Set([
  budgetQuestion,
  ...Object.values(criteria).map((advice) => `${advice} ${budgetQuestion}`),
]);
// Only a budget prompt rendered by this component can authorise the
// standalone amount that immediately follows it in the transcript.
export function isRenderedBudgetPrompt(content: string) {
  return budgetPrompts.has(content.trim());
}

// No products have been verified at this point. Only render the planner's
// choice of comparison criterion and question, never a proposed product.
export function decisionGuidance(
  plan: ShoppingPlan,
  missing: NonNullable<ShoppingPlan['missingDecisionInput']>
) {
  const question = questions[missing];
  const criterion = plan.researchFocus ?? plan.priority;
  const advice = criterion && criteria[criterion];
  return [advice, question].filter(Boolean).join(' ');
}
