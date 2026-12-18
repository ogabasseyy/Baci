import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ExperienceFrameFailure } from './ExperienceFrameFailure';

it.each([
  [true, true, 'Custom storefront unavailable. Continue in the native store.'],
  [true, false, 'Custom storefront unavailable. Continue in the native store.'],
  [false, true, 'Preview expired. Create a fresh owner launch.'],
  [false, false, 'Preview unavailable. Reopen the preview to check access.'],
] as const)('describes failure for host=%s expired=%s', (host, expired, message) => {
  render(<ExperienceFrameFailure host={host} expired={expired} />);
  expect(screen.getByRole('alert')).toHaveTextContent(message);
});
