import type { CustomQuizQuestionInput } from '@/schemas/quiz';

export interface CustomQuestionDraft {
  id: string;
  prompt: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOptionId: 'a' | 'b' | 'c' | 'd';
}

export function createEmptyCustomQuestionDraft(
  index: number
): CustomQuestionDraft {
  return {
    id: `custom-${index}-${Date.now()}`,
    prompt: '',
    optionA: '',
    optionB: '',
    optionC: '',
    optionD: '',
    correctOptionId: 'a',
  };
}

export function getCustomQuestionDraftError(
  draft: CustomQuestionDraft
): string | null {
  const options = [
    { id: 'a', label: draft.optionA.trim() },
    { id: 'b', label: draft.optionB.trim() },
    { id: 'c', label: draft.optionC.trim() },
    { id: 'd', label: draft.optionD.trim() },
  ].filter((option) => option.label.length > 0);
  const prompt = draft.prompt.trim();
  if (prompt.length < 8) {
    return 'Prompt must be at least 8 characters.';
  }
  if (options.length < 2) {
    return 'Enter at least 2 answer options.';
  }
  if (!options.some((option) => option.id === draft.correctOptionId)) {
    return `Selected correct answer (Option ${draft.correctOptionId.toUpperCase()}) cannot be empty.`;
  }
  return null;
}

export function hasInvalidCustomQuestionDrafts(
  drafts: CustomQuestionDraft[]
): boolean {
  return drafts.some((draft) => getCustomQuestionDraftError(draft) !== null);
}

export function toCustomQuestionInputs(
  drafts: CustomQuestionDraft[]
): CustomQuizQuestionInput[] {
  return drafts
    .map<CustomQuizQuestionInput | null>((draft) => {
      if (getCustomQuestionDraftError(draft) !== null) return null;
      const options = [
        { id: 'a', label: draft.optionA.trim() },
        { id: 'b', label: draft.optionB.trim() },
        { id: 'c', label: draft.optionC.trim() },
        { id: 'd', label: draft.optionD.trim() },
      ].filter((option) => option.label.length > 0);
      return {
        correctOptionId: draft.correctOptionId,
        options,
        prompt: draft.prompt.trim(),
      };
    })
    .filter((item): item is CustomQuizQuestionInput => item !== null);
}
