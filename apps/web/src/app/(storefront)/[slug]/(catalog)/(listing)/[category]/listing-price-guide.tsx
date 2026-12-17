import { formatCanonicalProductConditionLabel } from '@baci/shared/lib';
import { formatDisplayCurrency } from '@/lib/format-display-currency';
import type { NormalizedProduct } from '@/lib/normalize-product';
import { getProductUrl } from '@/lib/product-url';

type Listing = Pick<
  NormalizedProduct,
  | 'id'
  | 'slug'
  | 'name'
  | 'price'
  | 'availability'
  | 'category_slug'
  | 'condition'
  | 'product_key_specs'
  | 'canonical_url'
  | 'has_condition_offers'
  | 'has_variants'
>;
interface Props {
  label: string;
  prefix: string;
  products: Listing[];
  redmi?: boolean;
}

function money(value: number) {
  return formatDisplayCurrency(value, 'NGN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

export function priceGuideRange(rows: Listing[]) {
  const low = money(rows[0].price);
  const high = money(rows[rows.length - 1].price);
  return low === high ? low : `${low} to ${high}`;
}

function configuration(product: Listing) {
  if (product.has_condition_offers) return 'Compare conditions';
  if (product.has_variants) return 'Compare configurations';
  const specs = product.product_key_specs;
  const values = [formatCanonicalProductConditionLabel(product.condition)];
  for (const [key, label] of [
    ['ram_gb', 'RAM'],
    ['storage_gb', 'storage'],
  ] as const) {
    const raw = specs?.[key];
    if (typeof raw !== 'number' && typeof raw !== 'string') continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0)
      values.push(`${value} GB ${label}`);
  }
  return values.filter(Boolean).join(' · ');
}

function PriceTable({
  rows,
  label,
  prefix,
}: {
  rows: Listing[];
  label: string;
  prefix: string;
}) {
  return (
    <table className="w-full text-left text-sm [overflow-wrap:anywhere]">
      <caption className="sr-only">{label}</caption>
      <thead>
        <tr>
          <th scope="col" className="py-3">
            Product and details
          </th>
          <th scope="col" className="text-right">
            Listed price
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((product) => (
          <tr key={product.id}>
            <th scope="row">
              <a href={prefix + getProductUrl(product)}>{product.name}</a>
              <span>{configuration(product)}</span>
            </th>
            <td>{money(product.price)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function groupsFor(rows: Listing[], redmi: boolean) {
  if (redmi) {
    const isRedmi = (p: Listing) =>
      /^(?:xiaomi\s+)?redmi\b/i.test(p.name.trim());
    const phones = rows.filter(isRedmi);
    if (phones.length)
      return [
        { id: 'redmi-prices', name: 'Redmi phones', rows: phones },
        {
          id: 'other-prices',
          name: 'Other models',
          rows: rows.filter((p) => !isRedmi(p)),
        },
      ].filter((group) => group.rows.length);
  }
  // Keep equal prices in the same band, including when most listings share a price.
  const groups: { id: string; name: string; rows: Listing[] }[] = [];
  for (const row of rows) {
    let group = groups.at(-1);
    if (
      !group ||
      (group.rows.length >= Math.max(6, Math.ceil(rows.length / 3)) &&
        group.rows.at(-1)?.price !== row.price)
    ) {
      group = { id: `price-band-${groups.length + 1}`, name: '', rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}

export function ListingPriceGuide({
  products,
  label,
  prefix,
  redmi = false,
}: Props) {
  const rows = priceGuideRows(products);
  return (
    <PreparedPriceGuide
      products={rows}
      label={label}
      prefix={prefix}
      redmi={redmi}
    />
  );
}
export function priceGuideRows(products: Listing[]) {
  const seen = new Set<string>();
  const rows = products
    .filter((p) => {
      if (
        !p.slug ||
        !p.name?.trim() ||
        p.availability !== 'InStock' ||
        !Number.isFinite(p.price) ||
        p.price <= 0 ||
        seen.has(p.id)
      )
        return false;
      seen.add(p.id);
      return true;
    })
    .sort((a, b) => a.price - b.price);
  return rows;
}
// Brand headers share these filtered, sorted rows with the table.
export function PreparedPriceGuide({
  products: rows,
  label,
  prefix,
  redmi = false,
}: Props) {
  if (rows.length < 2) return null;
  const groups = groupsFor(rows, redmi);
  const cheapest = rows[0];
  const conditions = [
    ...new Set(
      rows
        .filter((p) => !p.has_condition_offers && !p.has_variants)
        .map((p) => formatCanonicalProductConditionLabel(p.condition))
        .filter(Boolean)
    ),
  ];
  return (
    <section
      id="compare-listed-prices"
      aria-labelledby="listing-price-guide"
      className="mx-auto mt-10 scroll-mt-32 max-w-5xl rounded-2xl border border-store-border bg-store-background p-4 text-store-background-text sm:p-6 [&_tbody_tr]:border-t [&_tbody_tr]:border-store-border [&_tbody_th]:py-3 [&_tbody_th]:pr-3 [&_tbody_th]:font-normal [&_tbody_a]:font-semibold [&_tbody_a]:text-store-primary [&_tbody_a]:underline [&_tbody_a]:underline-offset-4 [&_tbody_span]:block [&_tbody_span]:text-xs [&_tbody_span]:leading-5 [&_tbody_td]:text-right [&_tbody_td]:align-top [&_tbody_td]:py-3 [&_tbody_td]:font-semibold [&_tbody_td]:tabular-nums"
    >
      <h2 id="listing-price-guide" className="text-xl font-semibold">
        Compare {label} prices
      </h2>
      <p className="mt-2 text-sm leading-6">
        Listed prices for these {rows.length} products{' '}
        {cheapest.price === rows[rows.length - 1].price
          ? `are ${money(cheapest.price)}`
          : `range from ${priceGuideRange(rows)}`}
        .{' '}
        {conditions.length > 0 &&
          `Conditions shown here include ${conditions.join(', ')}.`}{' '}
        Select a product to check the exact price for your configuration.
      </p>
      {groups.length > 1 && (
        <nav aria-label="Jump to prices" className="mt-4 flex flex-wrap gap-2">
          {groups.map((group) => (
            <a
              key={group.id}
              className="rounded-full border border-store-border px-3 py-2 text-sm font-semibold text-store-primary"
              href={`#${group.id}`}
            >
              {group.id === 'redmi-prices'
                ? 'Redmi prices'
                : group.name || priceGuideRange(group.rows)}
            </a>
          ))}
        </nav>
      )}
      {groups.map((group) => (
        <div key={group.id} className="mt-5 scroll-mt-32" id={group.id}>
          {groups.length > 1 && (
            <h3 className="font-semibold">
              {group.name || priceGuideRange(group.rows)}
            </h3>
          )}
          <PriceTable
            label={group.name || `${label} ${priceGuideRange(group.rows)}`}
            rows={group.rows}
            prefix={prefix}
          />
        </div>
      ))}
      <details className="mt-4 border-t border-store-border py-3 text-sm leading-6">
        <summary className="cursor-pointer font-semibold">
          Which option has the lowest listed price here?
        </summary>
        <p>
          <a
            className="text-store-primary underline"
            href={prefix + getProductUrl(cheapest)}
          >
            {cheapest.name}
          </a>{' '}
          is listed at {money(cheapest.price)}. Compare the condition and
          included accessories before choosing.
        </p>
      </details>
      {rows.every((row) => row.category_slug === 'smartphones') && (
        <details className="border-t border-store-border py-3 text-sm leading-6">
          <summary className="cursor-pointer font-semibold">
            What should I check before buying a phone?
          </summary>
          <p>
            Compare the same storage size and condition. Check whether the model
            takes a physical SIM or eSIM and works with your network. For a used
            phone, check battery health, screen condition and carrier lock
            status.
          </p>
        </details>
      )}
      {rows.every((row) =>
        ['laptops', 'gaming-laptops', 'macbooks'].includes(row.category_slug)
      ) && (
        <details className="border-t border-store-border py-3 text-sm leading-6">
          <summary className="cursor-pointer font-semibold">
            How do I compare laptops at similar prices?
          </summary>
          <p>
            Match the processor generation and screen size first. For
            multitasking, compare RAM. For large local files, compare SSD
            capacity. Check the graphics requirements of your software and the
            battery condition of any used model.
          </p>
        </details>
      )}
    </section>
  );
}
