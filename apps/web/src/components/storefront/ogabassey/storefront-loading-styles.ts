import type { CSSProperties } from 'react';

export const shellChromeLoadingStyle = {
  background: 'transparent',
  boxSizing: 'border-box',
  color: 'var(--store-background-text, #111827)',
  padding: '0.75rem 1rem',
  position: 'relative',
  width: '100%',
  zIndex: 1,
} satisfies CSSProperties;

export const shellChromeLoadingBarStyle = {
  background:
    'linear-gradient(90deg, color-mix(in srgb, var(--store-primary, #2a2c6e) 10%, transparent) 0%, color-mix(in srgb, var(--store-primary, #2a2c6e) 18%, transparent) 50%, color-mix(in srgb, var(--store-primary, #2a2c6e) 10%, transparent) 100%)',
  backgroundSize: '200% 100%',
  borderRadius: '9999px',
  height: '2.5rem',
  width: '100%',
} satisfies CSSProperties;

export const shellChromeFrameStyle = {
  background: 'var(--storefront-shell-background, #0f0f0f)',
  borderBottom:
    '1px solid color-mix(in srgb, var(--store-background, #ffffff) 14%, transparent)',
  boxSizing: 'border-box',
  color: 'var(--store-primary-text, #ffffff)',
  margin: '-0.75rem -1rem 0.75rem',
  padding: '0.75rem 1rem',
} satisfies CSSProperties;

export const shellChromeFrameTopStyle = {
  alignItems: 'center',
  display: 'flex',
  gap: '0.75rem',
  minHeight: '3rem',
} satisfies CSSProperties;

export const shellChromeFrameLogoStyle = {
  background:
    'linear-gradient(90deg, var(--store-primary, #d62027) 0 28%, var(--store-primary-text, #ffffff) 28% 100%)',
  borderRadius: '9999px',
  height: '1.25rem',
  width: '8rem',
} satisfies CSSProperties;

export const shellChromeFrameSearchStyle = {
  background: 'var(--store-background, #ffffff)',
  borderRadius: '9999px',
  flex: '1 1 auto',
  height: '2.25rem',
  maxWidth: '48rem',
  opacity: 0.96,
} satisfies CSSProperties;

export const shellChromeFrameActionStyle = {
  background:
    'color-mix(in srgb, var(--store-primary-text, #ffffff) 24%, transparent)',
  borderRadius: '9999px',
  flex: '0 0 auto',
  height: '1.75rem',
  width: '1.75rem',
} satisfies CSSProperties;

export const shellChromeFrameNavStyle = {
  display: 'flex',
  gap: '0.75rem',
  marginTop: '0.75rem',
  overflow: 'hidden',
} satisfies CSSProperties;

export const shellChromeFrameNavItemStyle = {
  background:
    'color-mix(in srgb, var(--store-primary-text, #ffffff) 18%, transparent)',
  borderRadius: '9999px',
  flex: '0 0 auto',
  height: '1.5rem',
  width: '7rem',
} satisfies CSSProperties;

export const pageSkeletonContainerStyle = {
  background: 'var(--store-background, #ffffff)',
  display: 'flex',
  flexDirection: 'column',
  gap: '1rem',
  padding: '2rem 1rem',
} satisfies CSSProperties;

export const pageSkeletonHeroCardStyle = {
  background:
    'color-mix(in srgb, var(--store-background-text, #111827) 5%, transparent)',
  border: '1px solid var(--store-border, #e5e7eb)',
  borderRadius: '1.5rem',
  display: 'flex',
  flexDirection: 'column',
  gap: '0.75rem',
  padding: '1.5rem',
} satisfies CSSProperties;

export const pageSkeletonHeadingBarStyle = {
  background:
    'color-mix(in srgb, var(--store-background-text, #111827) 10%, transparent)',
  borderRadius: '0.375rem',
  height: '2rem',
  maxWidth: '18rem',
  width: '75%',
} satisfies CSSProperties;

export const pageSkeletonSubheadingBarStyle = {
  background:
    'color-mix(in srgb, var(--store-background-text, #111827) 10%, transparent)',
  borderRadius: '0.375rem',
  height: '1rem',
  maxWidth: '24rem',
  width: '66.666667%',
} satisfies CSSProperties;

export const pageSkeletonBodyCardStyle = {
  border: '1px solid var(--store-border, #e5e7eb)',
  borderRadius: '1rem',
  padding: '1.5rem',
} satisfies CSSProperties;

export const pageSkeletonBodyBarStyle = {
  background:
    'color-mix(in srgb, var(--store-background-text, #111827) 5%, transparent)',
  borderRadius: '0.375rem',
  height: '8rem',
  width: '100%',
} satisfies CSSProperties;
