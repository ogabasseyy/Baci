export type LetterPhase = 'draft' | 'open';

// Public Christmas wishes have different rules from the Wallet challenge.
// Leave unrelated enquiries, including shopping wish lists, to Ekaette.
export function santaLetterHelp(
  text: string,
  phase: LetterPhase,
  followUp = false
): string | null {
  if (text.length > 400) return null;
  const question = text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (
    /\b(refund|withdraw|complaint|order|delivery|repair|return|superquiz|quiz|card|password|pin|loan|instal+ments?|shipping|bank|payment|application|wish list|i wish to)\b/.test(
      question
    ) ||
    /\bletter to (?!santa\b|you\b|him\b|the north pole\b)/.test(question)
  )
    return null;

  const letter =
    /\b(letters?|wish|wishes|write to (you|santa)|write santa)\b/.test(
      question
    );
  const santa = /\b(santa|christmas)\b/.test(question);
  const timing =
    phase === 'open'
      ? 'Tap Send to Santa by 31 December, Lagos time. I’ll reply here.'
      : 'Save your draft now and send it from 25 to 31 December, Lagos time.';
  const greeting = followUp ? '' : 'Ho ho ho! 🎅🏾 ';
  const answer = (body: string) => (followUp ? body : `${body}\n\n${timing}`);

  const savingsQuestion =
    /\b(must i|do i (have|need) to|should i|how much (must|should|do) i) (have to )?(save|deposit|fund|join (the )?savings challenge)\b/.test(
      question
    ) ||
    /\b(havent saved|no savings|without saving|without joining|without a deposit|without savings|need savings)\b/.test(
      question
    ) ||
    /\bsavings?( challenge)? (required|optional|mandatory|compulsory|necessary)\b/.test(
      question
    );
  const aboutParticipation =
    /\b(participate|take part|enter|savings challenge)\b/.test(question);
  const simpleSavingsQuestion =
    /^(please )?((must i|should i|do i (need|have) to) (save|deposit)( money| anything| first| every day| daily)?|(what if )?i havent saved( anything| yet)?|is saving(s)? (required|optional|mandatory|compulsory|necessary))$/.test(
      question
    );
  if (
    savingsQuestion &&
    (letter ||
      santa ||
      aboutParticipation ||
      simpleSavingsQuestion ||
      followUp) &&
    !/\bsave (money on|on|for (a|an|the)|my|this)\b/.test(question)
  ) {
    return answer(
      'You can write to me even if you haven’t saved a naira yet. The Savings Challenge is optional. If you’ve been putting a little aside each day, I’d love to hear about it!'
    );
  }
  if (!letter && /\b(savings challenge|wallet)\b/.test(question)) return null;

  if (
    santa &&
    /\b(grant (me |my |a )?wish|help (me |us )?(to )?(buy|get|afford|pay for)|can santa (get|buy|give) me|can i (get|win) a (phone|laptop|gadget|device) from santa)\b/.test(
      question
    )
  ) {
    return answer(
      `${greeting}Which gadget have you got your eye on? Tell me what you’d use it for and what you can pay. I can’t promise a deal, but I’d love to read your wish.`
    );
  }
  if (
    ((letter || santa) &&
      /\b(when|what date|deadline|how long|too late|send (it |my letter )?now)\b/.test(
        question
      ) &&
      (letter || /\b(send|submit|write)\b/.test(question))) ||
    (followUp &&
      /^(and )?(when (can|do|should) i (send|submit)( it)?|can i send it now|whats the deadline)$/.test(
        question
      ))
  ) {
    return phase === 'open'
      ? `I’m taking letters now! ${timing}`
      : `I’ll start taking letters on Christmas Day. ${timing}`;
  }
  if ((letter || followUp) && /\b(example|sample)\b/.test(question)) {
    return answer(
      'Try something like this.\n\n“Dear Santa, I bake cakes in Ibadan. I’d love an iPhone 13 to take better photos of my cakes. My budget is ₦350,000. Can you help?”\n\nNow tell me your story in your own words.'
    );
  }
  if (
    (letter &&
      /\b(write|writing|put in|include|say|start|what to)\b/.test(question)) ||
    (followUp &&
      /^(and )?(what (do|should|can) i (say|include|write)|how (do|can) i (write|start) it)$/.test(
        question
      ))
  ) {
    return answer(
      `${greeting}Start with “Dear Santa” and tell me which gadget you’d love, why it matters to you and your budget. Write it just like you’re talking to me.`
    );
  }
  if (
    /^(hi |hello |please |santa )*(how (can|do|should) i (participate|take part|join in)|how to participate)$/.test(
      question
    ) ||
    (santa &&
      /\b(participate|take part|join|how (does|do)|enter|how to)\b/.test(
        question
      ) &&
      /\b(campaign|giveaway|participate|take part|christmas wish|santa work)\b/.test(
        question
      )) ||
    (letter &&
      /\b(send|submit|make|button|where|participate|join|can i|how to)\b/.test(
        question
      )) ||
    (followUp &&
      /^(how does (this|it) work|where do i start|how (can|do) i join)$/.test(
        question
      ))
  ) {
    return answer(
      `${greeting}Tap Write my letter below and tell me what you’d love for Christmas. You can take part just by sending your letter. The Savings Challenge is optional.`
    );
  }
  return null;
}
