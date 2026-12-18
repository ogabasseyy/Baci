import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Endpoint } from './endpoint';

it.each([
  'GET /catalog',
  'POST /orders/{orderId}/installments',
])('keeps the full route and distinguishes the verb for %s', (route) => {
  const { container } = render(<Endpoint>{route}</Endpoint>);
  const code = container.querySelector('code');
  expect(code).toHaveTextContent(route);
  expect(code).toHaveAttribute('data-verb', route.split(' ')[0]);
});
