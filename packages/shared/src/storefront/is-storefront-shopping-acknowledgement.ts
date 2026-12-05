export function isStorefrontShoppingAcknowledgement(text: string | undefined) {
  return /^(?:thanks(?: a lot)?|thank you(?: so much| very much)?|ok(?:ay)?|got it|noted|alright|cheers|perfect)[.!…]*$/i.test(
    text?.trim() ?? ''
  );
}
