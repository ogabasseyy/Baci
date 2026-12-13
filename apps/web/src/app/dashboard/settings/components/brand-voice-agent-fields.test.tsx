import type { StorefrontBrandSettings } from '@baci/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  type BrandVoiceAgentFieldErrors,
  BrandVoiceAgentFields,
} from './brand-voice-agent-fields';

function BrandVoiceAgentFieldsHarness({
  initialValue = {},
  errors,
  onChangeSpy,
}: {
  initialValue?: StorefrontBrandSettings;
  errors?: BrandVoiceAgentFieldErrors;
  onChangeSpy?: (next: StorefrontBrandSettings) => void;
}) {
  const [value, setValue] = useState<StorefrontBrandSettings>(initialValue);
  return (
    <BrandVoiceAgentFields
      value={value}
      errors={errors}
      onChange={(next) => {
        setValue(next);
        onChangeSpy?.(next);
      }}
    />
  );
}

describe('BrandVoiceAgentFields', () => {
  it('renders and updates all multi-tenant brand voice and AI discovery fields', () => {
    const onChangeSpy = vi.fn();
    render(
      <BrandVoiceAgentFieldsHarness
        initialValue={{
          seo_title_separator: '|',
          condition_label_preset: 'standard',
          assistant_name: 'Aria',
          chat_greeting: 'Welcome!',
          chat_fallback_copy: 'Try again shortly.',
          zero_result_heading: 'No matches yet',
          zero_result_body: 'Message us for sourcing.',
          llms_summary: 'Independent electronics retailer.',
          allow_agent_discovery: true,
        }}
        onChangeSpy={onChangeSpy}
      />
    );

    expect(screen.getByTestId('brand-voice-agent-fields')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('SEO title separator'), {
      target: { value: '—' },
    });
    fireEvent.change(screen.getByLabelText('Product condition labels'), {
      target: { value: 'nigerian_electronics' },
    });
    fireEvent.change(screen.getByLabelText('Assistant name'), {
      target: { value: 'Ekaette' },
    });
    fireEvent.change(screen.getByLabelText('Chat greeting'), {
      target: { value: 'Hi! Looking for a phone or laptop?' },
    });
    fireEvent.change(screen.getByLabelText('Chat fallback message'), {
      target: { value: 'Quick hiccup. Please try again.' },
    });
    fireEvent.change(screen.getByLabelText('Empty search heading'), {
      target: { value: 'Not in stock right now' },
    });
    fireEvent.change(screen.getByLabelText('Empty search message'), {
      target: { value: 'Ask our team to source it for you.' },
    });
    fireEvent.change(
      screen.getByLabelText('AI storefront summary (llms.txt)'),
      {
        target: { value: 'Phones, laptops, swaps & Pay Small Small.' },
      }
    );

    const toggle = screen.getByRole('switch', {
      name: 'Allow AI agent discovery',
    });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    expect(onChangeSpy).toHaveBeenLastCalledWith({
      seo_title_separator: '—',
      condition_label_preset: 'nigerian_electronics',
      assistant_name: 'Ekaette',
      chat_greeting: 'Hi! Looking for a phone or laptop?',
      chat_fallback_copy: 'Quick hiccup. Please try again.',
      zero_result_heading: 'Not in stock right now',
      zero_result_body: 'Ask our team to source it for you.',
      llms_summary: 'Phones, laptops, swaps & Pay Small Small.',
      allow_agent_discovery: false,
    });
  });

  it('defaults allow_agent_discovery to enabled and surfaces inline validation alerts', () => {
    render(
      <BrandVoiceAgentFieldsHarness
        errors={{
          assistant_name: 'Too long',
        }}
      />
    );

    expect(
      screen.getByRole('switch', { name: 'Allow AI agent discovery' })
    ).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Too long');
    expect(screen.getByLabelText('Assistant name')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
  });
});
