import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockUtilityCssImport = vi.fn();
const mockCoreCssImport = vi.fn();

vi.mock('@/app/(storefront)/storefront-utility.css', () => {
  mockUtilityCssImport();
  return {};
});

vi.mock('@/app/(storefront)/storefront-core.css', () => {
  mockCoreCssImport();
  return {};
});

const { default: ImeiCheckLayout } = await import('./layout');

describe('ImeiCheckLayout', () => {
  it('eagerly imports core and utility CSS and renders children', () => {
    expect(mockCoreCssImport).toHaveBeenCalledOnce();
    expect(mockUtilityCssImport).toHaveBeenCalledOnce();

    render(
      <ImeiCheckLayout>
        <main>IMEI check</main>
      </ImeiCheckLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('IMEI check');
  });
});
