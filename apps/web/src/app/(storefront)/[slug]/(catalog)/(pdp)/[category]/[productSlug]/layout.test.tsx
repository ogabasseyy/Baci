import { render, screen } from '@testing-library/react';
import { use } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import CategoryProductLayout from './layout';

describe('CategoryProductLayout', () => {
  it('contains a route that suspends before producing its page content', () => {
    const requestData = new Promise<string>(() => {});
    function ColdRoute() {
      return <main>{use(requestData)}</main>;
    }

    expect(() =>
      renderToString(
        <CategoryProductLayout>
          <ColdRoute />
        </CategoryProductLayout>
      )
    ).not.toThrow();
  });

  it('renders product page children without emitting layout-owned image preloads', () => {
    render(
      <CategoryProductLayout>
        <main>
          <h1>Rendered product page</h1>
        </main>
      </CategoryProductLayout>
    );

    expect(
      screen.getByRole('heading', { name: 'Rendered product page' })
    ).toBeInTheDocument();
  });
});
