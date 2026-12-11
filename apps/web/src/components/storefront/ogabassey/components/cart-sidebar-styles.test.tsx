import { render } from '@testing-library/react';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { CartSidebarStyles } from './cart-sidebar-styles';

describe('CartSidebarStyles', () => {
  it('emits inline drawer styles with scroll lock, reduced motion, and touch-target geometry', () => {
    render(<CartSidebarStyles />);

    const styles = Array.from(document.querySelectorAll('style'));
    expect(styles.length).toBeGreaterThan(0);

    const drawerDecls: Record<string, string> = {};
    const checkoutDecls: Record<string, string> = {};
    const stepDecls: Record<string, string> = {};
    let hasReducedMotionRule = false;
    let hasFocusVisibleRule = false;
    let hasScrollLockRule = false;

    for (const style of styles) {
      const root = postcss.parse(style.textContent ?? '');
      root.walkRules((rule) => {
        if (rule.selector === 'html:has(.ogab-cart-drawer)') {
          rule.walkDecls('overflow', (decl) => {
            if (decl.value === 'hidden') hasScrollLockRule = true;
          });
        }
        if (rule.selector === '.ogab-cart-drawer') {
          rule.walkDecls((decl) => {
            drawerDecls[decl.prop] = decl.value;
          });
        }
        if (
          rule.selector
            .split(',')
            .some(
              (selector) => selector.trim() === '.ogab-cart-drawer__checkout'
            )
        ) {
          rule.walkDecls((decl) => {
            checkoutDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector === '.ogab-cart-drawer__step') {
          rule.walkDecls((decl) => {
            stepDecls[decl.prop] = decl.value;
          });
        }
        if (rule.selector.includes(':focus-visible')) {
          hasFocusVisibleRule = true;
        }
      });
      root.walkAtRules('media', (atRule) => {
        if (atRule.params.includes('prefers-reduced-motion: reduce')) {
          hasReducedMotionRule = true;
        }
      });
    }

    expect(hasScrollLockRule).toBe(true);
    expect(hasReducedMotionRule).toBe(true);
    expect(hasFocusVisibleRule).toBe(true);
    expect(drawerDecls.position).toBe('fixed');
    expect(drawerDecls['z-index']).toBe('80');
    expect(drawerDecls['--drawer-surface']).toContain('light-dark(');
    expect(checkoutDecls.background).toBe('#bd202b');
    expect(checkoutDecls.color).toBe('white');
    expect(checkoutDecls['min-height']).toBe('2.75rem');
    expect(stepDecls.height).toBe('2.75rem');
    expect(document.querySelector('link[rel="stylesheet"]')).toBeNull();
  });
});
