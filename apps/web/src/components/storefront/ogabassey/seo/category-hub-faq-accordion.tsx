import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

export interface CategoryHubFaqAccordionItem {
  /**
   * Stable React key. Content-derived (question + answer) rather than index so
   * reordering FAQ items that share a question does not reuse open/closed
   * state for different content.
   */
  reactKey: string;
  /** Item identifier kept for contract compatibility. */
  value: string;
  question: string;
  /**
   * Pre-rendered answer node — a server-rendered `<SafeHtml>` element. Passing
   * it as a ReactNode slot keeps `sanitize-html` in the server graph; native
   * `<details name="category-hub-faq">` handles single-open disclosure with zero JS.
   */
  answer: ReactNode;
}

interface CategoryHubFaqAccordionProps {
  items: CategoryHubFaqAccordionItem[];
}

/**
 * Server-rendered exclusive disclosure list for category-hub FAQs using native
 * `<details name="category-hub-faq">` so zero client accordion JS ships.
 */
export function CategoryHubFaqAccordion({
  items,
}: CategoryHubFaqAccordionProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="w-full">
      {items.map((item) => (
        <details
          key={item.reactKey}
          name="category-hub-faq"
          className="group border-b border-store-background-text/10"
        >
          {/* Disable color transitions so system dark-mode token updates apply
              immediately inside CategoryHubSections' offscreen `content-auto`
              container instead of freezing at light-mode ink. */}
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-3 text-left text-sm font-semibold text-store-background-text/80 transition-none hover:text-store-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden">
            <span>{item.question}</span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-store-background-text/60 transition-transform duration-200 group-open:rotate-180"
            />
          </summary>
          <div className="pb-4 text-sm leading-7 text-store-background-text/70">
            {item.answer}
          </div>
        </details>
      ))}
    </div>
  );
}
