import './editor-test-setup';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mocks } from './editor-test-setup';
import { TemplateHeader } from './TemplateHeader';

it('shows draft-only actions for subpages and hides them during editing', () => {
  const props = {
    page: 'about',
    editing: null,
    hasUnsavedChanges: true,
    isSavingDraft: false,
    isPublishing: false,
    config: mocks.config,
    handleSaveDraft: vi.fn(),
    handlePublish: vi.fn(),
  };
  const view = render(<TemplateHeader {...props} />);
  expect(screen.queryByText('Publish')).toBeNull();
  fireEvent.click(screen.getByText('Save'));
  expect(props.handleSaveDraft).toHaveBeenCalledOnce();
  view.rerender(<TemplateHeader {...props} editing="Hello" />);
  expect(screen.queryByText('Save')).toBeNull();
});
