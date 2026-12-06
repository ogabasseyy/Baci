import { render } from '@testing-library/react';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { ComparisonTableStyles } from './comparison-table-styles';

describe('ComparisonTableStyles', () => {
  it('emits comparison grid, touch target, alert, and responsive rules inline', () => {
    render(<ComparisonTableStyles />);

    const tableDecls: Record<string, string> = {};
    const removeDecls: Record<string, string> = {};
    const alertDecls: Record<string, string> = {};
    const mobileProductDecls: Record<string, string> = {};
    let hasFocusVisibleRule = false;
    let hasThreeColGrid = false;

    for (const style of document.querySelectorAll('style')) {
      const root = postcss.parse(style.textContent ?? '');
      root.walkRules((rule) => {
        const inMobileMedia =
          rule.parent?.type === 'atrule' &&
          rule.parent.name === 'media' &&
          rule.parent.params.includes('max-width: 767px');

        if (inMobileMedia) {
          if (rule.selector === '.ogab-comparison__table') {
            rule.walkDecls((decl) => {
              mobileProductDecls[`table:${decl.prop}`] = decl.value;
            });
          }
          if (rule.selector === '.ogab-comparison__product') {
            rule.walkDecls((decl) => {
              mobileProductDecls[decl.prop] = decl.value;
            });
          }
          return;
        }
        if (rule.selector === '.ogab-comparison__table') {
          rule.walkDecls((decl) => {
            tableDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector === '.ogab-comparison__remove') {
          rule.walkDecls((decl) => {
            removeDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector === '.ogab-comparison__message[role="alert"]') {
          rule.walkDecls((decl) => {
            alertDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector.includes('.ogab-comparison__row')) {
          rule.walkDecls('grid-template-columns', (decl) => {
            if (decl.value.includes('repeat(3,')) hasThreeColGrid = true;
          });
        }
        if (rule.selector.includes(':focus-visible')) {
          hasFocusVisibleRule = true;
        }
      });
    }

    expect(tableDecls['min-width']).toBe('760px');
    expect(mobileProductDecls['table:min-width']).toBe('690px');
    expect(removeDecls['min-width']).toBe('44px');
    expect(removeDecls['min-height']).toBe('44px');
    expect(alertDecls.color).toBe('var(--comparison-accent)');
    expect(mobileProductDecls['padding-inline']).toBe('12px');
    expect(hasThreeColGrid).toBe(true);
    expect(hasFocusVisibleRule).toBe(true);
    expect(document.querySelector('link[rel="stylesheet"]')).toBeNull();
  });
});
