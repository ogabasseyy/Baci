import { render, screen } from '@testing-library/react';
import type { UIMessage } from 'ai';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { rendererPropsSpy } = vi.hoisted(() => ({
  rendererPropsSpy: vi.fn(),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('./GenerativeBlockRenderer', () => ({
  GenerativeBlockRenderer: (props: Record<string, unknown>) => {
    rendererPropsSpy(props);
    return <div>MockedRenderer</div>;
  },
}));

vi.mock('./json-render/BaciJsonRenderBlock', () => ({
  BaciJsonRenderBlock: () => <div>MockedJsonRender</div>,
}));

import { AgentMessageBubble } from './AgentMessageBubble';

describe('AgentMessageBubble', () => {
  it('forwards toolCallId through toToolPartLike to GenerativeBlockRenderer and renders text', () => {
    rendererPropsSpy.mockClear();
    const message = {
      id: 'msg-1',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'Here is your draft.' },
        {
          type: 'tool-prepareManualOrderDraft',
          toolCallId: 'call-unique-123',
          state: 'output-available',
          output: { ok: true },
        },
      ],
    } as unknown as UIMessage;

    render(
      <AgentMessageBubble
        attachedPhoto={null}
        merchantId="m-1"
        message={message}
        onDismissSheet={vi.fn()}
        onQuickPrompt={vi.fn()}
      />
    );

    expect(screen.getByText('Here is your draft.')).toBeTruthy();
    expect(screen.getByText('MockedRenderer')).toBeTruthy();
    expect(rendererPropsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        part: expect.objectContaining({
          type: 'tool-prepareManualOrderDraft',
          toolCallId: 'call-unique-123',
          state: 'output-available',
        }),
      })
    );
  });
});
