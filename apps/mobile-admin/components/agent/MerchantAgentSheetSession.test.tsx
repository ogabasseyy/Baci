import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

const { sendPromptMock, clearHistoryMock, stopMock } = vi.hoisted(() => ({
  sendPromptMock: vi.fn(async () => undefined),
  clearHistoryMock: vi.fn(),
  stopMock: vi.fn(),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: ({ name }: { name: string }) => <span>{name}</span>,
}));

vi.mock('@/hooks/useBranchScope', () => ({
  useBranchScope: () => ({ branchId: 'b-1' }),
}));

vi.mock('@/hooks/useBranches', () => ({
  useBranches: () => ({ data: [{ id: 'b-1', name: 'Ikeja Branch' }] }),
}));

vi.mock('@/hooks/agent/useMerchantAgentChat', () => ({
  useMerchantAgentChat: () => ({
    messages: [],
    isBusy: false,
    error: 'Assistant offline',
    sendPrompt: sendPromptMock,
    clearHistory: clearHistoryMock,
    stop: stopMock,
    getOriginatingPhotoForMessage: () => null,
  }),
}));

vi.mock('./AgentChatComposer', () => ({
  AgentChatComposer: ({ onSend }: { onSend: (t: string, p: null) => void }) => (
    <button onClick={() => onSend('Check stock', null)} type="button">
      MockSend
    </button>
  ),
}));

vi.mock('./AgentMessageBubble', () => ({
  AgentMessageBubble: () => <div>MockBubble</div>,
}));

const { mockAgentState } = vi.hoisted(() => ({
  mockAgentState: {
    screenContext: null,
    attachedPhoto: null,
    pendingPrompt: null,
    setAttachedPhoto: vi.fn(),
    consumePendingPrompt: vi.fn(() => null),
  },
}));

vi.mock('@/stores/agent-store', () => ({
  useAgentStore: Object.assign(
    (selector: (s: typeof mockAgentState) => unknown) =>
      selector(mockAgentState),
    { getState: () => mockAgentState }
  ),
}));

import { MerchantAgentSheetSession } from './MerchantAgentSheetSession';

describe('MerchantAgentSheetSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders branch scope, error banner, and wires composer send to chat', () => {
    render(
      <MerchantAgentSheetSession
        merchantId="m-1"
        onDismiss={vi.fn()}
        scopeKey="m-1:u-1"
        userId="u-1"
      />
    );

    expect(screen.getByText(/Ikeja Branch/)).toBeTruthy();
    expect(screen.getByText('Assistant offline')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'MockSend' }));
    expect(sendPromptMock).toHaveBeenCalledWith('Check stock', null);
  });
});
