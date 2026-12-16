import './editor-test-setup';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mocks } from './editor-test-setup';
import { templateHeadline } from './mobile-draft';
import { TemplateControls } from './TemplateControls';

it('leaves invalid edits open and applies valid text locally', () => {
  const props = {
    unified: true,
    config: mocks.config,
    canEdit: true,
    editing: '<invalid>',
    setEditing: vi.fn(),
    viewMode: 'chat',
    busy: false,
    setDesigning: vi.fn(),
    merchantId: 'synthetic',
    hero: templateHeadline(mocks.config),
    page: 'home',
    editLocalDraft: vi.fn(),
  };
  const view = render(<TemplateControls {...props} />);
  fireEvent.click(screen.getByText('Apply to draft'));
  expect(mocks.alert).toHaveBeenCalled();
  expect(props.editLocalDraft).not.toHaveBeenCalled();
  expect(props.setEditing).not.toHaveBeenCalled();
  view.rerender(<TemplateControls {...props} editing="New" />);
  fireEvent.click(screen.getByText('Apply to draft'));
  expect(props.editLocalDraft).toHaveBeenCalledOnce();
  expect(props.setEditing).toHaveBeenCalledWith(null);
});
