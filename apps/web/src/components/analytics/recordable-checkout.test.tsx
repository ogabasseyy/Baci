// @vitest-environment jsdom

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { isRecordableCheckoutDeclared } from '@/lib/posthog/checkout-recording-boundary';
import { RecordableCheckout } from './recordable-checkout';

describe('RecordableCheckout', () => {
  it('declares the checkout while mounted and withdraws on leaving', () => {
    expect(isRecordableCheckoutDeclared()).toBe(false);

    const view = render(<RecordableCheckout />);
    expect(isRecordableCheckoutDeclared()).toBe(true);

    view.unmount();
    expect(isRecordableCheckoutDeclared()).toBe(false);
  });
});
