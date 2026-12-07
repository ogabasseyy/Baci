import { describe, expect, it } from 'vitest';
import { merchantAgentCatalog } from './json-render-catalog';

describe('merchantAgentCatalog', () => {
  it('exposes the expected native commerce components and actions', () => {
    expect(merchantAgentCatalog.componentNames).toEqual(
      expect.arrayContaining([
        'Card',
        'Column',
        'Row',
        'MetricTile',
        'OrderItemTile',
        'ProductItemTile',
        'Callout',
        'ActionButton',
      ])
    );
    expect(merchantAgentCatalog.actionNames).toEqual(
      expect.arrayContaining(['askAssistant', 'openScreen'])
    );
  });

  it('generates an inline system prompt describing registered components', () => {
    const prompt = merchantAgentCatalog.prompt({ mode: 'inline' });
    expect(prompt).toContain('MetricTile');
    expect(prompt).toContain('askAssistant');
  });
});
