import { render } from '@testing-library/react';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { NewsletterPopupStyles } from './newsletter-popup-styles';

describe('NewsletterPopupStyles', () => {
  it('emits inline modal styles with accessible focus, touch targets, and light-dark tokens', () => {
    render(<NewsletterPopupStyles />);

    const cardDecls: Record<string, string> = {};
    const emailDecls: Record<string, string> = {};
    const submitDecls: Record<string, string> = {};
    const submitDisabledDecls: Record<string, string> = {};
    let hasFocusVisibleRule = false;

    for (const style of document.querySelectorAll('style')) {
      const root = postcss.parse(style.textContent ?? '');
      root.walkRules((rule) => {
        if (rule.selector === '.ogabassey-newsletter-card') {
          rule.walkDecls((decl) => {
            cardDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector === '.ogabassey-newsletter-email') {
          rule.walkDecls((decl) => {
            emailDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector === '.ogabassey-newsletter-submit') {
          rule.walkDecls((decl) => {
            submitDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector === '.ogabassey-newsletter-submit:disabled') {
          rule.walkDecls((decl) => {
            submitDisabledDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector.includes(':focus-visible')) {
          hasFocusVisibleRule = true;
        }
      });
    }

    expect(cardDecls.position).toBe('fixed');
    expect(cardDecls['z-index']).toBe('100');
    expect(cardDecls.background).toContain('light-dark(');
    expect(emailDecls['min-height']).toBe('2.75rem');
    expect(submitDecls['min-height']).toBe('2.75rem');
    expect(submitDecls.background).toBe('#b92025');
    expect(submitDisabledDecls.opacity).toBe('0.75');
    expect(hasFocusVisibleRule).toBe(true);
    expect(document.querySelector('link[rel="stylesheet"]')).toBeNull();
  });
});
