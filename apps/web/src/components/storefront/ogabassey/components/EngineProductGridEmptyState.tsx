'use client';

export const DEFAULT_ENGINE_GRID_EMPTY_HEADING =
  "We didn't find items matching those filters.";
export const DEFAULT_ENGINE_GRID_EMPTY_BODY =
  'Try clearing a filter or broadening your price range to see more options.';

export interface EngineProductGridEmptyStateProps {
  heading?: string;
  body?: string;
  onResetFilters: () => void;
}

export function EngineProductGridEmptyState({
  heading,
  body,
  onResetFilters,
}: EngineProductGridEmptyStateProps) {
  return (
    <div className="text-center py-20 bg-gray-50 rounded-2xl border border-gray-100">
      <p className="text-gray-700 font-semibold text-lg">
        {heading?.trim() || DEFAULT_ENGINE_GRID_EMPTY_HEADING}
      </p>
      <p className="mt-2 text-sm text-gray-500">
        {body?.trim() || DEFAULT_ENGINE_GRID_EMPTY_BODY}
      </p>
      <button
        onClick={onResetFilters}
        className="mt-4 text-red-600 font-semibold hover:underline"
        type="button"
      >
        Reset Filters
      </button>
    </div>
  );
}
