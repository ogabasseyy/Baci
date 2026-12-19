import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { phone, pro } from './fixtures';
import { Picker } from './picker';

it('searches models and excludes the other selection', () => {
  const select = vi.fn();
  render(
    <Picker
      phones={[phone, pro]}
      exclude="a"
      slot={1}
      select={select}
      close={() => {}}
    />
  );
  expect(screen.queryByText('HOT')).toBeNull();
  fireEvent.change(screen.getByLabelText('Search phones'), {
    target: { value: 'Pro' },
  });
  fireEvent.click(screen.getByText('Pro'));
  expect(select).toHaveBeenCalledWith(pro);
});
