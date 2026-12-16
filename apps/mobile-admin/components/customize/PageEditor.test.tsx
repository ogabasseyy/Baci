import './editor-test-setup';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mocks } from './editor-test-setup';
import { PageEditor } from './PageEditor';

it('keeps edits until discard and waits for explicit publish confirmation', () => {
  const change = vi.fn();
  render(
    <PageEditor unified page="home" pages={['home', 'about']} change={change} />
  );
  fireEvent.click(screen.getByText('Save'));
  expect(mocks.saveDraft).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Publish'));
  expect(mocks.alert.mock.calls.at(-1)?.[0]).toBe('Publish Changes');
  expect(mocks.publish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('about'));
  expect(change).not.toHaveBeenCalled();
  act(() => {
    mocks.alert.mock.calls.at(-1)?.[2][1].onPress();
  });
  expect(change).toHaveBeenCalledWith('about');
});
