'use client';

import { ListPlus, Plus, Trash2 } from 'lucide-react';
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

interface QuizAuthoringCustomQuestionsProps {
  drafts: CustomQuestionDraft[];
  onChange: (next: CustomQuestionDraft[]) => void;
}

export function QuizAuthoringCustomQuestions({
  drafts,
  onChange,
}: QuizAuthoringCustomQuestionsProps) {
  const updateDraft = (
    id: string,
    patch: Partial<Omit<CustomQuestionDraft, 'id'>>
  ) => {
    onChange(
      drafts.map((draft) => (draft.id === id ? { ...draft, ...patch } : draft))
    );
  };

  return (
    <details className="space-y-4 border-t pt-5">
      <summary className="flex cursor-pointer list-none items-center gap-2 border-b pb-3 text-sm font-semibold">
        <ListPlus className="size-4 text-primary" aria-hidden="true" />
        Custom Brand Questions (Optional
        {drafts.length > 0 ? ` · ${drafts.length}` : ''})
      </summary>
      <div className="space-y-4 pt-2">
        <p className="text-xs text-muted-foreground">
          Add sponsor-approved questions directly. They will be included before
          any AI-generated topic questions.
        </p>
        {drafts.map((draft, index) => (
          <div
            key={draft.id}
            className="space-y-3 rounded-lg border bg-muted/20 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Custom question {index + 1}
              </span>
              <button
                type="button"
                aria-label={`Remove custom question ${index + 1}`}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
                onClick={() =>
                  onChange(drafts.filter((item) => item.id !== draft.id))
                }
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                Remove
              </button>
            </div>
            <label className="grid gap-1.5 text-sm font-medium">
              Question prompt
              <input
                className="h-10 min-w-0 rounded-lg border bg-background px-3 text-sm"
                maxLength={300}
                placeholder="Which REDMI Note feature gives fast charging?"
                value={draft.prompt}
                onChange={(event) =>
                  updateDraft(draft.id, { prompt: event.target.value })
                }
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(
                [
                  ['a', 'optionA', 'Option A'],
                  ['b', 'optionB', 'Option B'],
                  ['c', 'optionC', 'Option C'],
                  ['d', 'optionD', 'Option D'],
                ] as const
              ).map(([optId, key, label]) => (
                <label key={optId} className="grid gap-1 text-xs font-medium">
                  {label}
                  <input
                    className="h-9 min-w-0 rounded-md border bg-background px-2.5 text-sm"
                    maxLength={160}
                    placeholder={label}
                    value={draft[key]}
                    onChange={(event) =>
                      updateDraft(draft.id, { [key]: event.target.value })
                    }
                  />
                </label>
              ))}
            </div>
            <label className="grid max-w-xs gap-1 text-xs font-medium">
              Correct answer
              <select
                className="h-9 rounded-md border bg-background px-2.5 text-sm"
                value={draft.correctOptionId}
                onChange={(event) =>
                  updateDraft(draft.id, {
                    correctOptionId: event.target.value as
                      | 'a'
                      | 'b'
                      | 'c'
                      | 'd',
                  })
                }
              >
                <option value="a">Option A</option>
                <option value="b">Option B</option>
                <option value="c">Option C</option>
                <option value="d">Option D</option>
              </select>
            </label>
            {getCustomQuestionDraftError(draft) ? (
              <p className="text-xs text-destructive" role="alert">
                {getCustomQuestionDraftError(draft)}
              </p>
            ) : null}
          </div>
        ))}
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"
          onClick={() =>
            onChange([
              ...drafts,
              createEmptyCustomQuestionDraft(drafts.length + 1),
            ])
          }
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add custom question
        </button>
      </div>
    </details>
  );
}
