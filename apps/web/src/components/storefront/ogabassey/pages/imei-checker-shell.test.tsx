import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { imeiCheckerPageStyles } from './imei-checker-page-styles';
import { OgabasseyImeiCheckerShell } from './imei-checker-shell';

describe('OgabasseyImeiCheckerShell', () => {
  it('wraps children in the full-page checker chrome', () => {
    const { container } = render(
      <OgabasseyImeiCheckerShell>
        <p>Checker body</p>
      </OgabasseyImeiCheckerShell>
    );

    expect(screen.getByText('Checker body')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass(
      'min-h-screen',
      'pt-4',
      'md:pt-8'
    );
  });

  it('omits the chrome when the parent already owns the page shell', () => {
    const { container } = render(
      <OgabasseyImeiCheckerShell omitShell>
        <p>Checker body</p>
      </OgabasseyImeiCheckerShell>
    );

    expect(container.firstElementChild?.tagName).toBe('P');
    expect(container.firstElementChild).not.toHaveClass('min-h-screen');
  });

  it('derives IMEI checker surfaces and buttons from storefront tokens without light-dark overrides', () => {
    expect(imeiCheckerPageStyles).toContain(
      '--imei-paper: var(--store-background, var(--store-surface-paper-default, #faf8f5))'
    );
    expect(imeiCheckerPageStyles).toContain(
      '--imei-ink: var(--store-background-text, var(--store-surface-ink-default, #231f1c))'
    );
    expect(imeiCheckerPageStyles).toContain(
      '--imei-primary: var(--store-primary, var(--store-swap-primary-default, #c82b30))'
    );
    expect(imeiCheckerPageStyles).toContain(
      '--imei-primary-text: var(--store-primary-text, var(--store-swap-primary-text-default, #ffffff))'
    );
    expect(imeiCheckerPageStyles).not.toContain('--store-background:');
    expect(imeiCheckerPageStyles).not.toContain('light-dark(');
  });
});
