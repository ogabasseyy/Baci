import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { phone } from './fixtures';
import { Photo } from './phone';

it('prioritises comparison images and reserves dimensions', () => {
  render(<Photo eager phone={{ ...phone, image: '/phone.png' }} />);
  const image = screen.getByAltText(phone.name);
  expect(image).toHaveAttribute('fetchpriority', 'high');
  expect(image).toHaveAttribute('width', '220');
});
