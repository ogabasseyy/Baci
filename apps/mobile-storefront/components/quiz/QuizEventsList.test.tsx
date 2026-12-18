import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QuizEventsList } from './QuizEventsList';
import { createQuizLobbyStyles } from './QuizLobby.styles';
import type { QuizThemeColors } from './quiz-theme';

jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');
jest.mock('../storefront/GadgetPatternBackground', () => ({
  GadgetPatternBackground: () => null,
}));
jest.mock('@/components/ads/AdSlot', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');
  return {
    AdSlot: ({
      clearance,
      placement,
    }: {
      clearance?: string;
      placement: string;
    }) =>
      React.createElement(View, {
        testID: `ad-slot-${placement}-${clearance ?? 'default'}`,
      }),
  };
});

const themeColors: QuizThemeColors = {
  background: '#fff',
  border: '#ddd',
  card: '#fff',
  error: '#dc2626',
  muted: '#e5e7eb',
  primary: '#dc2626',
  primaryLowOpacity: 'rgba(220, 38, 38, 0.1)',
  primaryForeground: '#fff',
  success: '#16a34a',
  text: '#111827',
  textSecondary: '#6b7280',
  warning: '#f59e0b',
};

describe('QuizEventsList', () => {
  it('keeps a recovery action when the retained event is missing from the refreshed list', () => {
    const onResume = jest.fn();
    const onStart = jest.fn();
    render(
      <QuizEventsList
        events={[]}
        isStarting={false}
        onResume={onResume}
        onStart={onStart}
        resumeEventId="cancelled"
        styles={createQuizLobbyStyles(themeColors)}
      />
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Recover quiz attempt' })
    );
    expect(onResume).toHaveBeenCalledWith('cancelled');
    expect(
      screen.getByRole('button', { name: 'Recover quiz attempt' })
    ).toHaveStyle({ minHeight: 54 });
    expect(onStart).not.toHaveBeenCalled();
  });
  it('resumes the existing attempt without opening rules or starting another attempt', () => {
    const onResume = jest.fn();
    const onStart = jest.fn();
    render(
      <QuizEventsList
        events={[
          {
            id: 'resume',
            title: 'Resume me',
            prizeName: 'Phone',
            startsAt: null,
            endsAt: null,
            status: 'active',
            questionCount: 5,
          },
        ]}
        isStarting={false}
        onStart={onStart}
        onResume={onResume}
        resumeEventId="resume"
        styles={createQuizLobbyStyles(themeColors)}
      />
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Resume quiz Resume me' })
    );
    expect(onResume).toHaveBeenCalledWith('resume');
    expect(onStart).not.toHaveBeenCalled();
    expect(screen.queryByRole('header', { name: 'How to play' })).toBeNull();
  });
  it('refreshes the lobby when the player pulls down', () => {
    const onRefresh = jest.fn<() => Promise<void>>(async () => undefined);
    render(
      <QuizEventsList
        events={[]}
        fetchEvents={jest.fn(async () => [])}
        isStarting={false}
        onRefresh={onRefresh}
        onStart={jest.fn()}
        styles={createQuizLobbyStyles(themeColors)}
      />
    );

    const list = screen.getByLabelText('Available quiz events');
    expect(list.props.onRefresh).toEqual(expect.any(Function));
    fireEvent(list, 'refresh');

    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('renders open events and triggers start callback', () => {
    const onStart = jest.fn();
    render(
      <QuizEventsList
        events={[
          {
            id: 'another-quiz',
            title: 'Another Quiz',
            prizeName: 'Phone',
            startsAt: null,
            endsAt: null,
            status: 'active',
            questionCount: 10,
          },
          {
            id: 'event-1',
            title: 'Open Quiz',
            prizeName: 'Smartphone',
            startsAt: null,
            endsAt: null,
            status: 'active',
            questionCount: 10,
            mode: 'test',
            timePerQuestionSeconds: 10,
            timeZone: 'Africa/Lagos',
          },
        ]}
        fetchEvents={jest.fn(async () => [])}
        isStarting={false}
        onStart={onStart}
        styles={createQuizLobbyStyles(themeColors)}
        focusedEventId="event-1"
        resumeEventId="event-1"
      />
    );

    expect(screen.getByTestId('quiz-gadget-pattern-background')).toBeTruthy();
    expect(screen.getByText("OGABASSEY'S SUPERQUIZ")).toBeTruthy();
    expect(screen.getByText('Play for more than the prize.')).toBeTruthy();
    expect(screen.getByText(/within reach of more Nigerians/i)).toBeTruthy();
    expect(screen.getByText(/close the digital divide/i)).toBeTruthy();

    expect(
      screen.getByLabelText('Available quiz events').props.data[0].id
    ).toBe('event-1');
    expect(screen.queryByText('Another Quiz')).toBeNull();
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText(/Play for free Open Quiz/i));
    expect(screen.queryByLabelText(/Resume quiz Open Quiz/i)).toBeNull();
    expect(screen.getByRole('header', { name: 'How to play' })).toBeTruthy();
    fireEvent.press(
      screen.getByRole('checkbox', { name: 'Accept quiz rules and terms' })
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Accept and play quiz' })
    );

    expect(onStart).toHaveBeenCalledWith('event-1', true);
  });

  it('offers scheduled events as waiting rooms', () => {
    const onStart = jest.fn();
    render(
      <QuizEventsList
        events={[
          {
            id: 'event-2',
            title: 'Scheduled Quiz',
            prizeName: 'Tablet',
            serverNow: '2099-01-01T00:00:00.000Z',
            startsAt: '2099-01-01T00:10:00.000Z',
            endsAt: null,
            status: 'scheduled',
            questionCount: 5,
          },
        ]}
        fetchEvents={jest.fn(async () => [])}
        isStarting={false}
        onStart={onStart}
        styles={createQuizLobbyStyles(themeColors)}
      />
    );

    const enterWaitingRoom = screen.getByLabelText(
      'Enter waiting room Scheduled Quiz'
    );
    expect(enterWaitingRoom.props.accessibilityState).toEqual({
      disabled: false,
    });
    fireEvent.press(enterWaitingRoom);
    expect(screen.getByRole('header', { name: 'How to play' })).toBeTruthy();
    fireEvent.press(
      screen.getByRole('checkbox', { name: 'Accept quiz rules and terms' })
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Accept and play quiz' })
    );
    expect(screen.getByText('Waiting room')).toBeTruthy();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('keeps the programme purpose visible when no quiz is available', () => {
    render(
      <QuizEventsList
        events={[]}
        fetchEvents={jest.fn(async () => [])}
        isStarting={false}
        onStart={jest.fn()}
        styles={createQuizLobbyStyles(themeColors)}
      />
    );

    expect(screen.getByText("OGABASSEY'S SUPERQUIZ")).toBeTruthy();
    expect(screen.getByText('No quiz events available.')).toBeTruthy();
  });

  describe('bugfix: signed-out sign-in action looked like plain text', () => {
    it('renders the sign-in action as a filled primary button', () => {
      const onSignIn = jest.fn();
      render(
        <QuizEventsList
          events={[]}
          isSignedIn={false}
          isStarting={false}
          onSignIn={onSignIn}
          onStart={jest.fn()}
          styles={createQuizLobbyStyles(themeColors)}
        />
      );

      const button = screen.getByRole('button', { name: 'Sign in to play' });
      expect(button).toHaveStyle({
        backgroundColor: themeColors.primary,
        minHeight: 54,
      });
      expect(screen.getByText('Sign in to play')).toHaveStyle({
        color: themeColors.primaryForeground,
      });
      fireEvent.press(button);
      expect(onSignIn).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the list footer ad suppressed until the rules modal finishes dismissing', () => {
    const { Modal } = jest.requireActual(
      'react-native'
    ) as typeof import('react-native');
    const { UNSAFE_getByType } = render(
      <QuizEventsList
        events={[
          {
            id: 'event-1',
            title: 'Open Quiz',
            prizeName: 'Smartphone',
            startsAt: null,
            endsAt: null,
            status: 'active',
            questionCount: 10,
          },
        ]}
        isStarting={false}
        onStart={jest.fn()}
        styles={createQuizLobbyStyles(themeColors)}
      />
    );

    expect(screen.getByTestId('ad-slot-FOOTER_ANCHOR-wide')).toBeTruthy();

    fireEvent.press(screen.getByLabelText(/Play for free Open Quiz/i));
    expect(screen.queryByTestId('ad-slot-FOOTER_ANCHOR-wide')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Close quiz rules' }));
    // Still suppressed while native slide-dismissal completes:
    expect(screen.queryByTestId('ad-slot-FOOTER_ANCHOR-wide')).toBeNull();

    fireEvent(UNSAFE_getByType(Modal), 'dismiss');
    expect(screen.getByTestId('ad-slot-FOOTER_ANCHOR-wide')).toBeTruthy();
  });
});
