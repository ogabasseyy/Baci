import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: ({ name }: { name: string }) => <span>{name}</span>,
}));

vi.mock('@/hooks/agent/agent-photo-attach', () => ({
  pickAgentPhoto: vi.fn(async () => null),
}));

import { AgentChatComposer } from './AgentChatComposer';

describe('AgentChatComposer', () => {
  it('sends trimmed text and triggers stop when busy', async () => {
    const onSend = vi.fn(async () => undefined);
    const onStop = vi.fn();

    const { rerender } = render(
      <AgentChatComposer
        attachedPhoto={null}
        isBusy={false}
        onAttachPhoto={vi.fn()}
        onSend={onSend}
        onStop={onStop}
      />
    );

    const input = screen.getByPlaceholderText(/Ask Baci/i);
    fireEvent.change(input, { target: { value: '  Show unpaid orders  ' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));

    expect(onSend).toHaveBeenCalledWith('Show unpaid orders', null);

    rerender(
      <AgentChatComposer
        attachedPhoto={null}
        isBusy={true}
        onAttachPhoto={vi.fn()}
        onSend={onSend}
        onStop={onStop}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Stop/i }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
