const INDEPENDENT_TOPIC =
  /^(?:(?:(?:please|can\s+you|could\s+you|would\s+you)\s+)?tell\s+me\s+(?:a|another)\s+(?:joke|story|riddle|fun\s+fact)|(?:what\s+is|what['’]s)\s+(?:artificial\s+intelligence|machine\s+learning|ai)|what\s+can\s+i\s+do\s+to\s+relax|(?:what\s+is|what['’]s)\s+(?:the\s+)?weather(?:\s+in\s+(?:lagos|abuja|nigeria))?)[\s.!?]*$/i;

export function isIndependentTopic(text: string): boolean {
  return INDEPENDENT_TOPIC.test(text.trim());
}
