import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  CategoryHubFaqAccordion,
  type CategoryHubFaqAccordionItem,
} from './category-hub-faq-accordion';

function buildItems(): CategoryHubFaqAccordionItem[] {
  return [
    {
      reactKey: 'q1-a1',
      value: 'faq-0',
      question: 'What matters most?',
      answer: <p>Battery, camera, and storage.</p>,
    },
    {
      reactKey: 'q2-a2',
      value: 'faq-1',
      question: 'Do you deliver nationwide?',
      answer: <span>Yes, across Nigeria.</span>,
    },
  ];
}

describe('CategoryHubFaqAccordion', () => {
  it('renders each question inside a native exclusive details disclosure with its answer', () => {
    const { container } = render(
      <CategoryHubFaqAccordion items={buildItems()} />
    );

    const details = container.querySelectorAll('details[name="category-hub-faq"]');
    expect(details).toHaveLength(2);
    expect(screen.getByText('What matters most?')).toBeInTheDocument();
    expect(
      screen.getByText('Battery, camera, and storage.')
    ).toBeInTheDocument();
    expect(screen.getByText('Do you deliver nationwide?')).toBeInTheDocument();
    expect(screen.getByText('Yes, across Nigeria.')).toBeInTheDocument();
  });

  it('renders nothing meaningful when there are no items', () => {
    const { container } = render(<CategoryHubFaqAccordion items={[]} />);

    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('p')).toBeNull();
    expect(screen.queryByText(/deliver/i)).not.toBeInTheDocument();
  });

  it('keeps answer content aligned with its question after a reorder', () => {
    const first: CategoryHubFaqAccordionItem[] = [
      {
        reactKey: 'same-battery',
        value: 'faq-0',
        question: 'What matters most?',
        answer: <p>Battery.</p>,
      },
      {
        reactKey: 'same-camera',
        value: 'faq-1',
        question: 'What matters most?',
        answer: <p>Camera.</p>,
      },
    ];

    const { container, rerender } = render(
      <CategoryHubFaqAccordion items={first} />
    );

    expect(
      screen.getAllByText(/Battery\.|Camera\./).map((node) => node.textContent)
    ).toEqual(['Battery.', 'Camera.']);

    const detailsBefore = container.querySelectorAll('details');
    detailsBefore[0].open = true;

    rerender(
      <CategoryHubFaqAccordion items={[first[1], first[0]] as typeof first} />
    );

    // Content-derived keys move with their content, so the reordered array
    // preserves open state on the Battery <details> element rather than index 0.
    expect(
      screen.getAllByText(/Battery\.|Camera\./).map((node) => node.textContent)
    ).toEqual(['Camera.', 'Battery.']);
    const detailsAfter = container.querySelectorAll('details');
    expect(detailsAfter[0].open).toBe(false);
    expect(detailsAfter[1].open).toBe(true);
  });

  it('scopes the native details group name when groupName is provided', () => {
    const { container } = render(
      <CategoryHubFaqAccordion
        groupName="deferred-category-hub-faq"
        items={buildItems()}
      />
    );

    const details = container.querySelectorAll(
      'details[name="deferred-category-hub-faq"]'
    );
    expect(details).toHaveLength(2);
  });

  it('disables color transitions on disclosure summaries so dark-mode tokens resolve immediately inside content-auto sections', () => {
    const { container } = render(
      <CategoryHubFaqAccordion items={buildItems()} />
    );

    const summaries = container.querySelectorAll('summary');
    expect(summaries).toHaveLength(2);
    for (const summary of summaries) {
      expect(summary).toHaveClass('text-store-background-text/80');
      expect(summary).toHaveClass('transition-none');
      expect(summary).not.toHaveClass('transition-all');
    }
  });
});
