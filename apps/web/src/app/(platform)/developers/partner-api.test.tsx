import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { partnerInstallmentInputSchema } from '@/schemas/partner-installment-input';
import { orderSchema } from '@/schemas/partner-order-submission';
import { partnerQuoteRequestSchema } from '@/schemas/partner-quote-request';
import { PartnerApi } from './partner-api';

describe('Partner API documentation', () => {
  it('links the partner guide and publishes the tested OpenAPI contract', () => {
    render(<PartnerApi />);
    const link = screen.getByRole('link', {
      name: /Download partner OpenAPI/i,
    });
    expect(link).toHaveAttribute('href', '/partners/v1/openapi.json');
    const spec = JSON.parse(
      readFileSync(
        resolve(__dirname, '../../../../public/partners/v1/openapi.json'),
        'utf8'
      )
    );
    expect(spec).toEqual(
      parse(
        readFileSync(
          resolve(
            __dirname,
            '../../../../../../docs/partners/delivery-api.openapi.yaml'
          ),
          'utf8'
        )
      )
    );
    for (const [path, methods] of Object.entries(spec.paths)) {
      for (const method of Object.keys(methods as object)) {
        expect(
          screen.getByText(
            (_, el) =>
              el?.tagName === 'CODE' &&
              el.textContent === `${method.toUpperCase()} ${path}`
          )
        ).toBeInTheDocument();
      }
    }
  });

  it('shows valid requests and separates activation, handoff and settlement', () => {
    const { container } = render(<PartnerApi />);
    const section = container.querySelector('#partner-api');
    expect(section).toHaveTextContent(/separate approval/i);
    expect(section).toHaveTextContent(/merchant decides when to ship/i);
    expect(section).toHaveTextContent('balance_due_on_delivery');
    const examples = Array.from(
      section?.querySelectorAll('pre code') ?? [],
      (el) => JSON.parse(el.textContent ?? '')
    );
    expect(examples).toHaveLength(3);
    expect(partnerQuoteRequestSchema.parse(examples[0]).items).toHaveLength(1);
    expect(orderSchema.parse(examples[1])).toMatchObject({
      settlement_method: 'ship_on_credit',
    });
    expect(partnerInstallmentInputSchema.parse(examples[2])).toEqual({
      amount_minor: 4000000,
    });
  });
});
