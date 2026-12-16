import './editor-test-setup';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mocks } from './editor-test-setup';
import { HeadlineEditor } from './HeadlineEditor';

it('unlocks a failed template rewrite without applying an edit', async () => {
  const setBusy = vi.fn();
  const change = vi.fn();
  mocks.api.mockRejectedValueOnce(Error('Offline'));
  render(
    <HeadlineEditor
      merchantId="qa"
      title="Before"
      busy={false}
      setBusy={setBusy}
      onChange={change}
    />
  );
  fireEvent.change(screen.getAllByRole('textbox')[1], {
    target: { value: 'Shorter' },
  });
  fireEvent.click(screen.getByText('Rewrite headline'));
  expect(await screen.findByText('Offline')).toBeTruthy();
  expect(change).not.toHaveBeenCalled();
  expect(setBusy).toHaveBeenLastCalledWith('');
});
