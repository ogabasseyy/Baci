import { describe, expect, it, jest } from '@jest/globals';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Modal } from 'react-native';
import { maybeShowQuizStartInterstitial } from '@/lib/quiz-start-interstitial';
import { quizPlayerPrewarm } from '@/services/quiz-player-prewarm';
import type { QuizEvent } from '@/services/quiz-types';
import { useAuthStore } from '@/stores/auth-store';
import { QuizWaitingRoom } from './QuizWaitingRoom';

jest.mock('@/services/quiz-player-prewarm', () => ({
  quizPlayerPrewarm: { prewarmQuizPlayerPass: jest.fn() },
}));

jest.mock('@/lib/quiz-start-interstitial', () => ({
  maybeShowQuizStartInterstitial: jest.fn(async () => 'skipped'),
}));

let mockRewardedWatching = false;
jest.mock('@/hooks/use-quiz-rewarded-badge', () => ({
  useQuizRewardedBadge: () => ({
    available: false,
    dismiss: jest.fn(),
    isWatching: mockRewardedWatching,
    justEarned: false,
    roomBlocked: false,
    watchAd: jest.fn(),
    watchFailed: false,
  }),
}));

const mockMaybeShowQuizStartInterstitial = jest.mocked(
  maybeShowQuizStartInterstitial
);

jest.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      card: '#fff',
      error: '#f00',
      muted: '#aaa',
      primary: '#f90',
      primaryLowOpacity: '#321',
      primaryForeground: '#000',
      success: '#0f8',
      text: '#111',
      textSecondary: '#666',
      warning: '#fb0',
    },
  }),
}));

jest.mock('@/components/ads/AdSlot', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    AdSlot: ({ placement }: { placement: string }) =>
      React.createElement(View, { testID: `ad-slot-${placement}` }),
  };
});

function countTestIdOccurrences(testID: string): number {
  let count = 0;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const record = node as {
      children?: unknown;
      props?: { testID?: unknown };
    };
    if (record.props?.testID === testID) count += 1;
    if (record.children !== undefined) walk(record.children);
  };
  walk(screen.toJSON());
  return count;
}

const scheduled: QuizEvent = {
  endsAt: '2099-01-01T01:10:00.000Z',
  id: 'event-1',
  prizeName: 'Phone',
  questionCount: 10,
  startsAt: '2099-01-01T01:00:00.000Z',
  status: 'scheduled',
  title: 'Noon Quiz',
  serverNow: '2099-01-01T00:59:00.000Z',
  timePerQuestionSeconds: 10,
};

describe('QuizWaitingRoom', () => {
  it('renders event details and leaves on request', () => {
    const onExit = jest.fn();
    render(
      <QuizWaitingRoom
        event={scheduled}
        onExit={onExit}
        onStart={jest.fn()}
        refresh={jest.fn(async () => [scheduled])}
      />
    );
    expect(screen.getByText('Noon Quiz')).toBeTruthy();
    expect(screen.getByText('Win Phone')).toBeTruthy();
    expect(screen.getByText('10 questions')).toBeTruthy();
    expect(
      screen.getByLabelText('Waiting room for Noon Quiz').props.edges
    ).toBeUndefined();
    const scrollView = screen.getByLabelText('Scrollable waiting room');
    expect(scrollView.props.keyboardShouldPersistTaps).toBe('handled');
    expect(scrollView.props.showsVerticalScrollIndicator).toBe(false);
    expect(scrollView.props.contentContainerStyle).toEqual(
      expect.objectContaining({ flexGrow: 1, paddingBottom: 40 })
    );
    fireEvent.press(screen.getByRole('button', { name: 'Leave waiting room' }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('opens the rules without an acceptance gate', () => {
    render(
      <QuizWaitingRoom
        event={scheduled}
        onExit={jest.fn()}
        onStart={jest.fn()}
        refresh={jest.fn(async () => [scheduled])}
      />
    );
    fireEvent.press(screen.getByRole('button', { name: 'View rules' }));
    expect(screen.getByRole('header', { name: 'How to play' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Close rules' }));
    expect(screen.queryByRole('header', { name: 'How to play' })).toBeNull();
  });

  it('holds the rules button while a rewarded ad is loading', () => {
    // Regression: opening rules mid-load would let the rewarded LOADED
    // callback present over the modal and its live banner.
    mockRewardedWatching = true;
    try {
      render(
        <QuizWaitingRoom
          event={scheduled}
          onExit={jest.fn()}
          onStart={jest.fn()}
          refresh={jest.fn(async () => [scheduled])}
        />
      );
      const rulesButton = screen.getByRole('button', { name: 'View rules' });
      expect(rulesButton.props.accessibilityState).toMatchObject({
        disabled: true,
      });
    } finally {
      mockRewardedWatching = false;
    }
  });

  it('keeps a single footer ad slot while the rules modal is open', () => {
    // Regression: the waiting-room FOOTER_ANCHOR must unmount while the
    // modal's own slot is visible so only one banner request is live.
    // The modal renders in a separate root outside query traversal, so
    // count across the full rendered tree instead of getAllByTestId.
    const { UNSAFE_getByType } = render(
      <QuizWaitingRoom
        event={scheduled}
        onExit={jest.fn()}
        onStart={jest.fn()}
        refresh={jest.fn(async () => [scheduled])}
      />
    );
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(1);
    fireEvent.press(screen.getByRole('button', { name: 'View rules' }));
    expect(screen.getByRole('header', { name: 'How to play' })).toBeTruthy();
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(1);
    fireEvent.press(screen.getByRole('button', { name: 'Close rules' }));
    // The base slot stays withheld through dismissal; only onDismiss proves
    // the modal-owned slot is gone.
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(0);
    act(() => {
      UNSAFE_getByType(Modal).props.onDismiss();
    });
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(1);
  });

  it('withholds the footer slot while a fullscreen ad owns the screen', async () => {
    // Regression: a presented pre-quiz interstitial covers the lobby, so
    // FOOTER_ANCHOR must unmount until it closes instead of requesting
    // underneath it.
    mockMaybeShowQuizStartInterstitial.mockResolvedValueOnce('shown');
    render(
      <QuizWaitingRoom
        event={scheduled}
        onExit={jest.fn()}
        onStart={jest.fn()}
        refresh={jest.fn(async () => [scheduled])}
      />
    );
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(1);
    await waitFor(() => {
      expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(0);
    });
    const onClosed =
      mockMaybeShowQuizStartInterstitial.mock.calls.at(-1)?.[0]?.onClosed;
    expect(typeof onClosed).toBe('function');
    act(() => {
      onClosed?.();
    });
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(1);
  });

  it('bugfix: covers the room with an ad-break notice before the full-screen ad', async () => {
    // The ad used to appear the instant it loaded, over live buttons.
    mockMaybeShowQuizStartInterstitial.mockReturnValueOnce(
      new Promise<'shown' | 'skipped'>(() => undefined)
    );
    render(
      <QuizWaitingRoom
        event={scheduled}
        onExit={jest.fn()}
        onStart={jest.fn()}
        refresh={jest.fn(async () => [scheduled])}
      />
    );
    expect(screen.queryByTestId('quiz-ad-break-notice')).toBeNull();
    const options = mockMaybeShowQuizStartInterstitial.mock.calls.at(-1)?.[0];

    act(() => {
      void options?.beforePresent?.();
    });

    expect(screen.getByTestId('quiz-ad-break-notice')).toBeTruthy();
    // Nothing requests a banner underneath the notice.
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(0);

    act(() => {
      options?.onClosed?.();
    });
    expect(screen.queryByTestId('quiz-ad-break-notice')).toBeNull();
    expect(countTestIdOccurrences('ad-slot-FOOTER_ANCHOR')).toBe(1);
  });

  it('renders study card notes, sponsor tagline, and total-timer copy when configured', () => {
    const sponsored = {
      ...scheduled,
      sponsorName: 'Xiaomi · REDMI Nigeria',
      sponsorTagline: 'Find Your Fit',
      studyNotes: ['120W HyperCharge', '200MP Pro camera'],
      timerMode: 'total_time_only' as const,
    };
    render(
      <QuizWaitingRoom
        event={sponsored}
        onExit={jest.fn()}
        onStart={jest.fn()}
        refresh={jest.fn(async () => [sponsored])}
      />
    );

    expect(screen.getByText('Find Your Fit')).toBeTruthy();
    expect(screen.getByText('Study before the round')).toBeTruthy();
    expect(screen.getByText('120W HyperCharge')).toBeTruthy();
    expect(screen.getByText('200MP Pro camera')).toBeTruthy();
    expect(
      screen.getByText('Total round countdown (no per-question cutoff)')
    ).toBeTruthy();
  });
});

it('only prewarms a waiting-room event with the edge admission opt-in', () => {
  const flag = process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  const previousUser = useAuthStore.getState().user;
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
  useAuthStore.setState({
    user: { id: 'reader' } as NonNullable<typeof previousUser>,
  });
  jest.mocked(quizPlayerPrewarm.prewarmQuizPlayerPass).mockClear();
  try {
    const live = {
      ...scheduled,
      mode: 'live',
      backendMode: 'edge_rooms',
      rulesVersion: 'live-v1',
    } as const;
    const actions = {
      onExit: jest.fn(),
      onStart: jest.fn(),
      refresh: jest.fn(async () => [live]),
    };
    const view = render(<QuizWaitingRoom event={live} {...actions} />);
    expect(quizPlayerPrewarm.prewarmQuizPlayerPass).not.toHaveBeenCalled();
    view.rerender(
      <QuizWaitingRoom
        event={{ ...live, edgeAdmissionEnabled: true }}
        {...actions}
      />
    );
    expect(quizPlayerPrewarm.prewarmQuizPlayerPass).toHaveBeenCalledTimes(1);
    expect(quizPlayerPrewarm.prewarmQuizPlayerPass).toHaveBeenCalledWith(
      live.id,
      'reader',
      'live-v1'
    );
    view.unmount();
  } finally {
    useAuthStore.setState({ user: previousUser });
    if (flag === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = flag;
  }
});
