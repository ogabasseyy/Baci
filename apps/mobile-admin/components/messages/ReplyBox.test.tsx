import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';
import { INBOX_REPLY_MAX_LENGTH } from '@/schemas/merchant-inbox';
import { ReplyBox } from './ReplyBox';

describe('ReplyBox', () => {
  it('stays editable during queued sends and invokes onSend when enabled', () => {
    const onChangeDraft = vi.fn();
    const onSend = vi.fn();
    render(
      <ReplyBox
        canSend
        colors={LIGHT_COLORS}
        draft="Next reply"
        onChangeDraft={onChangeDraft}
        onSend={onSend}
        status="sending"
      />
    );

    const input = screen.getByLabelText('Reply');
    fireEvent.change(input, { target: { value: 'Follow-up text' } });
    expect(onChangeDraft).toHaveBeenCalledWith('Follow-up text');

    const sendBtn = screen.getByLabelText('Send reply');
    expect(sendBtn).not.toBeDisabled();
    fireEvent.click(sendBtn);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('disables send when canSend is false and shows character counter near limit', () => {
    const onSend = vi.fn();
    const nearLimitDraft = 'a'.repeat(INBOX_REPLY_MAX_LENGTH - 150);
    render(
      <ReplyBox
        canSend={false}
        colors={LIGHT_COLORS}
        draft={nearLimitDraft}
        onChangeDraft={vi.fn()}
        onSend={onSend}
      />
    );

    const sendBtn = screen.getByLabelText('Send reply');
    expect(sendBtn).toBeDisabled();
    fireEvent.click(sendBtn);
    expect(onSend).not.toHaveBeenCalled();

    expect(
      screen.getByText(`${nearLimitDraft.length}/${INBOX_REPLY_MAX_LENGTH}`)
    ).toBeInTheDocument();
  });
});
