'use client';

import { useState, useEffect, useRef } from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import { getStorefrontLocale } from '@/lib/storefront-localization';
import { buildProductSpecData } from '@/lib/storefront-specs/spec-data';
import {
    buildProductComparisonMatrix,
    type ProductComparisonMatrixRow,
} from '@/lib/storefront-specs/spec-matrix';
import type { Product } from '../types';
import { ComparisonTableStyles } from './comparison-table-styles';
import { ComparisonSlotCell } from './ComparisonSlotCell';
import type { SearchResultProduct } from './comparison-search-types';
import { toComparisonProduct } from './to-comparison-product';
import { useComparisonProductSearch } from './use-comparison-product-search';

interface ProductComparisonTableProps {
    mainProduct: Product;
    initialComparisonProduct?: Product;
    storeSlug?: string;
    showAddProductAction?: boolean;
}

const FALLBACK_PRICE_CURRENCY = 'NGN';
const SUPPORTED_CURRENCY_CODES = typeof Intl.supportedValuesOf === 'function' ? new Set(Intl.supportedValuesOf('currency')) : null;
function getSafeCurrencyCode(currency?: string | null) {
    const code = currency?.trim().toUpperCase();
    return code && /^[A-Z]{3}$/.test(code) && (!SUPPORTED_CURRENCY_CODES || SUPPORTED_CURRENCY_CODES.has(code)) ? code : FALLBACK_PRICE_CURRENCY;
}

const _priceFormatterCache = new Map<string, Intl.NumberFormat>();

function getPriceFormatter(locale: string, currency: string): Intl.NumberFormat {
    const key = `${locale}:${currency}`;
    let formatter = _priceFormatterCache.get(key);
    if (!formatter) {
        formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
        _priceFormatterCache.set(key, formatter);
    }
    return formatter;
}

export function ProductComparisonTable({
    mainProduct,
    initialComparisonProduct,
    storeSlug,
    showAddProductAction = false,
}: ProductComparisonTableProps) {
    const [comparisonProducts, setComparisonProducts] = useState<Product[]>(() => initialComparisonProduct ? [initialComparisonProduct] : []);
    const [isSearching, setIsSearching] = useState<number | null>(null);
    const {
        query,
        results,
        loading,
        searchError,
        handleQueryChange,
        resetSearch,
    } = useComparisonProductSearch({ mainProduct, comparisonProducts });
    const searchInputRef = useRef<HTMLInputElement>(null);
    const merchantContext = useMerchantSafe();
    const basePath = merchantContext?.basePath ?? (storeSlug ? `/${storeSlug}` : '');
    const priceLocale = getStorefrontLocale(merchantContext?.merchant?.country);
    const priceCurrency = getSafeCurrencyCode(merchantContext?.merchant?.payout_currency);

    const getProductHref = (product: Product) => {
        const categorySlug = product.categorySlug || mainProduct.categorySlug || 'products';
        return asRoute(`${basePath}/${categorySlug}/${product.slug}`);
    };

    useEffect(() => {
        if (isSearching !== null) {
            searchInputRef.current?.focus();
        }
    }, [isSearching]);

    const addProduct = (rawProduct: SearchResultProduct) => {
        const product = toComparisonProduct(
            rawProduct,
            (price) => getPriceFormatter(priceLocale, priceCurrency).format(price),
            mainProduct.merchantId
        );

        setComparisonProducts(prev => [...prev, product]);
        setIsSearching(null);
        resetSearch();
    };

    const startSearch = (slotIndex: number) => {
        setIsSearching(slotIndex);
        resetSearch();
    };

    const removeProduct = (index: number) => {
        setComparisonProducts(prev => prev.filter((_, i) => i !== index));
    };

    const comparisonColumns = [mainProduct, ...comparisonProducts];
    const comparisonMatrix = buildProductComparisonMatrix({
        products: comparisonColumns,
    });
    const summarySpecsByColumn = comparisonColumns.map(
        (product) => buildProductSpecData(product).specs
    );

    const getMatrixCellValue = (
        row: ProductComparisonMatrixRow,
        columnIndex: number,
        hasProduct: boolean
    ) => {
        if (!hasProduct) {
            return '';
        }

        return row.values[columnIndex] || '—';
    };

    const renderSummaryColumn = (columnIndex: number, hasProduct: boolean) => {
        const items = hasProduct ? summarySpecsByColumn[columnIndex] || [] : [];

        if (items.length === 0) {
            return <div className="ogab-comparison__summary" />;
        }

        return (
            <div className="ogab-comparison__summary">
                {items.map((item) => (
                    <div key={`${item.label}-${item.value}`} className="ogab-comparison__summary-item">
                        <div className="ogab-comparison__summary-label">{item.label}</div>
                        <div className="ogab-comparison__summary-value">{item.value}</div>
                    </div>
                ))}
            </div>
        );
    };

    return (
        <>
            {showAddProductAction && comparisonProducts.length < 2 && (
                <button
                    type="button"
                    className="mb-3 min-h-11 rounded-xl bg-store-primary px-4 text-sm font-semibold text-[var(--store-primary-text,#fff)]"
                    onClick={() => startSearch(comparisonProducts.length)}
                >
                    Add another product
                </button>
            )}
            <div className="ogab-comparison" role="region" aria-label="Product specifications comparison" tabIndex={0}>
                <ComparisonTableStyles />
                <div className="ogab-comparison__table">
                    <div className="ogab-comparison__products">
                        <div className="ogab-comparison__product ogab-comparison__current">
                            <div className="ogab-comparison__badge-wrap">
                                <span className="ogab-comparison__badge">
                                    Current
                                </span>
                            </div>
                            <div className="ogab-comparison__image">
                                <CdnFormatImage
                                    src={mainProduct.images?.[0] || mainProduct.image}
                                    alt={mainProduct.name}
                                    fill
                                    sizes="112px"
                                    className="object-contain"
                                />
                            </div>
                            <h3 className="ogab-comparison__name">{mainProduct.name}</h3>
                            <p className="ogab-comparison__price">{mainProduct.price}</p>
                        </div>

                        {[0, 1].map((slotIdx) => {
                            const product = comparisonProducts[slotIdx];
                            const isSlotSearching = isSearching === slotIdx;

                            return (
                                <ComparisonSlotCell
                                    key={slotIdx}
                                    slotIdx={slotIdx}
                                    product={product}
                                    isSearching={isSlotSearching}
                                    mainCategoryLabel={mainProduct.category}
                                    getProductHref={getProductHref}
                                    onRemoveProduct={removeProduct}
                                    onStartSearch={startSearch}
                                    onCancelSearch={() => {
                                        setIsSearching(null);
                                        resetSearch();
                                    }}
                                    query={query}
                                    setQuery={handleQueryChange}
                                    results={results}
                                    loading={loading}
                                    searchError={searchError}
                                    onSelectProduct={addProduct}
                                    searchInputRef={searchInputRef}
                                    locale={priceLocale}
                                    currencyCode={priceCurrency}
                                />
                            );
                        })}
                    </div>

                    <div className="ogab-comparison__body">
                        <div className="ogab-comparison__row" role="group" aria-label="Key specifications">
                            <div className="ogab-comparison__label">
                                Key Specs
                            </div>
                            <div className="ogab-comparison__summaries">
                                {renderSummaryColumn(0, true)}
                                {renderSummaryColumn(1, Boolean(comparisonProducts[0]))}
                                {renderSummaryColumn(2, Boolean(comparisonProducts[1]))}
                            </div>
                        </div>

                        {comparisonMatrix.groups.map((category) => (
                            <div key={category.category}>
                                <div className="ogab-comparison__group">
                                    {category.category}
                                </div>

                                {category.rows.map((item) => (
                                    <div key={`${category.category}-${item.label}`} className="ogab-comparison__row ogab-comparison__spec-row">
                                        <div className="ogab-comparison__label">
                                            {item.label}
                                        </div>

                                        <div className="ogab-comparison__value">
                                            {getMatrixCellValue(item, 0, true)}
                                        </div>

                                        <div className="ogab-comparison__value">
                                            {getMatrixCellValue(item, 1, Boolean(comparisonProducts[0]))}
                                        </div>

                                        <div className="ogab-comparison__value">
                                            {getMatrixCellValue(item, 2, Boolean(comparisonProducts[1]))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ))}

                        {comparisonMatrix.groups.length === 0 && (
                            <div className="ogab-comparison__message">
                                No detailed specifications available for the main product.
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </>
    );
}
