import { PreparedPriceGuide } from './prepared-price-guide';
import {
  type PriceGuideProps as Props,
  priceGuideRows,
} from './price-guide-rows';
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
