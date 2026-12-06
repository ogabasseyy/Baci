'use client';

import type {
  ChatComparisonCard,
  ChatComparisonItem,
  ChatDeliveryQuote,
  ChatSpecHighlight,
} from '@/schemas/chat-auto-reply';

type EkaetteRichAttachmentsProps = {
  comparisonCard?: ChatComparisonCard;
  specHighlights?: ChatSpecHighlight[];
  deliveryQuote?: ChatDeliveryQuote;
};

function safeHttpsUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function availabilityLabel(
  availability: ChatComparisonItem['availability']
): string {
  if (availability === 'in_stock') return 'In stock';
  if (availability === 'out_of_stock') return 'Out of stock';
  return 'Check options';
}

function formatDeliveryPrice(price: number, currency: string): string {
  if (price === 0) return 'Free';
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(price);
  } catch {
    return `${currency} ${price.toLocaleString('en-NG')}`;
  }
}

export function EkaetteRichAttachments({
  comparisonCard,
  specHighlights,
  deliveryQuote,
}: EkaetteRichAttachmentsProps) {
  if (!comparisonCard && !specHighlights?.length && !deliveryQuote) {
    return null;
  }

  return (
    <div className="mt-1 flex w-full flex-col gap-2">
      {comparisonCard && (
        <section
          aria-label={comparisonCard.title}
          className="overflow-x-auto rounded-xl border border-border bg-card p-3 text-xs text-card-foreground"
        >
          <p className="mb-2 font-medium text-foreground">
            {comparisonCard.title}
          </p>
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="pb-1.5 pr-3 font-medium">
                  Model
                </th>
                <th scope="col" className="pb-1.5 pr-3 font-medium">
                  Price
                </th>
                <th scope="col" className="pb-1.5 pr-3 font-medium">
                  Details
                </th>
                <th scope="col" className="pb-1.5 font-medium">
                  Stock
                </th>
              </tr>
            </thead>
            <tbody>
              {comparisonCard.items.map((item) => {
                const detail =
                  [item.variantSummary, item.specSummary]
                    .filter(Boolean)
                    .join(' · ') || '—';
                return (
                  <tr
                    key={item.slug}
                    className="border-b border-border/60 last:border-b-0"
                  >
                    <td className="py-1.5 pr-3 font-medium text-foreground">
                      {item.name}
                      {item.brand ? (
                        <span className="ml-1 font-normal text-muted-foreground">
                          ({item.brand})
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {item.priceLabel}
                    </td>
                    <td className="py-1.5 pr-3 text-muted-foreground">
                      {detail}
                    </td>
                    <td className="py-1.5 whitespace-nowrap">
                      {availabilityLabel(item.availability)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {specHighlights && specHighlights.length > 0 && (
        <section
          aria-label="Official specifications"
          className="rounded-xl border border-border bg-card p-3 text-xs text-card-foreground"
        >
          <p className="mb-2 font-medium text-foreground">
            Official specifications
          </p>
          <dl className="flex flex-col gap-2">
            {specHighlights.map((spec) => {
              const href = safeHttpsUrl(spec.source);
              return (
                <div
                  key={`${spec.productName}:${spec.topic}`}
                  className="flex flex-col gap-0.5"
                >
                  <dt className="font-medium text-foreground">
                    {spec.productName} ·{' '}
                    <span className="font-normal text-muted-foreground">
                      {spec.topic}
                    </span>
                  </dt>
                  <dd className="text-muted-foreground">
                    {spec.summary}{' '}
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2 text-primary"
                      >
                        Source
                      </a>
                    ) : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      )}

      {deliveryQuote && (
        <section
          aria-label={`Delivery estimate for ${deliveryQuote.state}`}
          className="rounded-xl border border-border bg-card p-3 text-xs text-card-foreground"
        >
          <p className="mb-1 font-medium text-foreground">
            Delivery to {deliveryQuote.state}
          </p>
          <p className="mb-2 text-muted-foreground">
            {deliveryQuote.timelineNote}
          </p>
          {deliveryQuote.options.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {deliveryQuote.options.map((option) => (
                <li
                  key={`${option.displayName}:${option.price}:${option.deliveryRange ?? ''}`}
                  className="rounded-full border border-border bg-muted px-2.5 py-1 text-foreground"
                >
                  <span className="font-medium">{option.displayName}</span>:{' '}
                  {formatDeliveryPrice(option.price, option.currency)}
                  {option.deliveryRange ? ` (${option.deliveryRange})` : ''}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
