import {
  type SearchAssistanceProposal,
  type SearchRefinements,
  searchAssistanceQuerySchema,
} from '@baci/shared/lib';
import { type ComponentProps, useState } from 'react';
import { Keyboard } from 'react-native';
import { useSearchAssistance } from '@/hooks/use-search-assistance';
import type { Product } from '@/types/product';
import SearchAssistanceSuggestions from './SearchAssistanceSuggestions';
import SearchResultsHeader from './SearchResultsHeader';

type SearchScreenComposerProps = Omit<
  ComponentProps<typeof SearchResultsHeader>,
  'suggestions' | 'followUp'
> & {
  committedQuery: string;
  currency?: string;
  onApplyAssistance?: (proposal: SearchAssistanceProposal) => void;
  products: Product[];
  refinements?: SearchRefinements;
  showCatalogSuggestions: boolean;
};

export function SearchScreenComposer({
  committedQuery,
  currency,
  onApplyAssistance,
  onClearQuery,
  onQueryChange,
  onSubmitQuery,
  products,
  query,
  refinements,
  showCatalogSuggestions,
  ...header
}: SearchScreenComposerProps) {
  const [submittedTerm, setSubmittedTerm] = useState('');
  const [question, setQuestion] = useState('');
  const term = query.trim();
  const assistance = useSearchAssistance(term);
  const isTagged = Boolean(
    submittedTerm &&
      submittedTerm === term &&
      assistance.enabled &&
      onApplyAssistance
  );
  const validQuestion = searchAssistanceQuerySchema.safeParse(question);
  const canSend = validQuestion.success && !assistance.pending;
  const showCatalog =
    showCatalogSuggestions && !assistance.pending && !assistance.proposal;

  const editTerm = () => {
    setSubmittedTerm('');
    setQuestion('');
    assistance.dismiss();
  };
  const clearTerm = () => {
    editTerm();
    onClearQuery();
  };

  return (
    <SearchResultsHeader
      {...header}
      query={query}
      onClearQuery={clearTerm}
      onQueryChange={(value) => {
        if (submittedTerm) editTerm();
        onQueryChange(value);
      }}
      onSubmitQuery={() => {
        if (searchAssistanceQuerySchema.safeParse(term).success) {
          setSubmittedTerm(term);
        }
        onSubmitQuery();
      }}
      followUp={
        isTagged
          ? {
              term,
              text: question,
              canSend,
              onChange: setQuestion,
              onEdit: editTerm,
              onSend: () => {
                if (!canSend) return;
                Keyboard.dismiss();
                void assistance.ask(validQuestion.data);
              },
            }
          : undefined
      }
      suggestions={
        onApplyAssistance ? (
          <SearchAssistanceSuggestions
            assistance={assistance}
            currency={currency}
            showCatalogSuggestions={showCatalog}
            query={query}
            resultQuery={committedQuery}
            activeFilters={refinements}
            products={
              showCatalog
                ? products.map((product) => ({
                    price: product.searchMatch
                      ? (product.searchMatch.price ?? Number.NaN)
                      : product.price,
                    condition:
                      product.searchMatch?.condition ?? product.condition,
                  }))
                : []
            }
            colors={header.colors}
            onApply={(proposal) => {
              onApplyAssistance(proposal);
              setQuestion('');
            }}
          />
        ) : null
      }
    />
  );
}
