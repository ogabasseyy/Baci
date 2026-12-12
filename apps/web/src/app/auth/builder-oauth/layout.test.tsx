import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import styles from './consent.module.css';
import BuilderConsentLayout from './layout';

vi.mock('@/app/app-sans-font', () => ({
  AppSansFont: ({ children }: { children: ReactNode }) => (
    <div data-testid="app-sans-font">{children}</div>
  ),
}));

it('renders the active consent screen inside the styled auth shell and app font wrapper', () => {
  render(
    <BuilderConsentLayout>
      <main id="main-content">
        <h1>Connect Baci</h1>
      </main>
    </BuilderConsentLayout>
  );
  const main = screen.getByRole('main');
  expect(main).toHaveAttribute('id', 'main-content');
  expect(screen.getByTestId('app-sans-font')).toContainElement(main);
  expect(main.parentElement).toHaveClass(styles.page);
  expect(screen.getByRole('heading', { name: 'Connect Baci' })).toBeVisible();
});
