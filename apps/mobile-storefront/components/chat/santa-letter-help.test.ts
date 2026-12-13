import { santaLetterHelp } from './santa-letter-help';

it.each([
  ['How do I write a letter to Santa?', /Dear Santa/],
  ['Santa, how can I write you a letter?', /Dear Santa/],
  ['How can I write to you?', /Dear Santa/],
  ['What should I put in my Santa letter?', /budget/],
  ['How do I participate?', /write my letter/i],
  ['How do I join the Santa campaign?', /write my letter/i],
  ['How do I make a wish?', /write my letter/i],
  ['Must I save?', /optional/i],
  ['Do I have to join the Savings Challenge?', /optional/i],
  ['Is saving compulsory?', /optional/i],
  ['How much do I have to save to write Santa?', /optional/i],
  ['Can I participate without saving?', /optional/i],
  ['How do I write Santa a letter?', /Dear Santa/],
  ['Can you show me an example letter to Santa?', /Dear Santa, I/],
  ['Santa how far, how do I take part?', /write my letter/i],
  ['Can I write to Santa without joining the savings challenge?', /optional/i],
  ['Do I need to save 80% before writing to Santa?', /optional/i],
  ['What if I haven’t saved anything?', /optional/i],
  ['Do I have to save every day?', /optional/i],
  ['Can Santa help me buy a phone?', /can’t promise/i],
  ['Santa, can you help me get an iPhone 15?', /can’t promise/i],
  ['Can Santa grant my wish?', /can’t promise/i],
  ['When can I send my letter?', /25.*31 December/],
  ['Where is the letter button?', /write my letter/i],
])('recognises %s', (question, expected) => {
  const reply = santaLetterHelp(question, 'draft');
  expect(reply).toMatch(expected);
  expect(reply).toMatch(/25.*31 December/);
});

it('answers follow-ups in context and changes the instructions when wishes open', () => {
  expect(santaLetterHelp('When can I send it?', 'draft')).toBeNull();
  expect(santaLetterHelp('When can I send it?', 'draft', true)).toMatch(
    /25.*31 December/
  );
  expect(santaLetterHelp('What should I say?', 'open', true)).toMatch(
    /Dear Santa/
  );
  expect(santaLetterHelp('How do I participate?', 'open')).toMatch(
    /Send to Santa.*31 December/
  );
  expect(santaLetterHelp('Must I save?', 'open')).not.toMatch(/save draft/i);
});

it.each([
  'Santa, how much is the iPhone 15?',
  'Can you help me buy a phone?',
  'How can I save money on this phone?',
  'How do I participate in SuperQuiz?',
  'How do I join the savings challenge?',
  'Must I save my card?',
  'I wish to buy a phone. Can I pay in instalments?',
  'How can I make a wish list?',
  'I wish to make a payment',
  'Can I write a letter to my supplier?',
  'I wish to know where my parcel is',
  'Santa, how do I join your affiliate programme?',
  'Please write a letter to the bank.',
  'Can Santa track my order?',
  'How do I send it back?',
  'How do I get a refund from the Santa Savings Challenge?',
  'I want to send a letter of complaint.',
  'Can I save my address?',
])('leaves ordinary requests alone even after a Santa reply: %s', (question) => {
  expect(santaLetterHelp(question, 'draft', true)).toBeNull();
});
