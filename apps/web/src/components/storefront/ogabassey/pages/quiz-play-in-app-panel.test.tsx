import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OGABASSEY_STOREFRONT_APP_STORE_URL,
  OGABASSEY_STOREFRONT_PLAY_STORE_URL,
} from '@/config/platform';
import { appQuizEvent } from './app-quiz-event.test-support';
import { QuizPlayInAppPanel } from './quiz-play-in-app-panel';

vi.mock('../components/deferred-ad-unit', () => ({
  DeferredAdUnit: ({ placementKey }: { placementKey: string }) => (
    <div data-placement-key={placementKey} data-testid="quiz-app-panel-ad" />
  ),
}));

describe('QuizPlayInAppPanel', () => {
  it('sends shoppers to both app stores', () => {
    render(<QuizPlayInAppPanel events={[]} />);

    expect(
      screen.getByRole('heading', { name: 'Play in the Ogabassey app to win' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Get it on Google Play' })
    ).toHaveAttribute('href', OGABASSEY_STOREFRONT_PLAY_STORE_URL);
    expect(
      screen.getByRole('link', { name: 'Download on the App Store' })
    ).toHaveAttribute('href', OGABASSEY_STOREFRONT_APP_STORE_URL);
    expect(screen.getByTestId('quiz-app-panel-ad')).toHaveAttribute(
      'data-placement-key',
      'CONTENT_BREAK'
    );
    expect(screen.queryByRole('list', { name: 'Quizzes in the app' })).toBeNull();
  });

  it('lists current quizzes with their prize and status, without a web start button', () => {
    render(
      <QuizPlayInAppPanel
        events={[
          appQuizEvent(),
          appQuizEvent({
            id: '22222222-2222-4222-8222-000000000009',
            status: 'scheduled',
            title: 'Weekend Quiz',
          }),
        ]}
      />
    );

    const list = screen.getByRole('list', { name: 'Quizzes in the app' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText('Redmi Warriors')).toBeInTheDocument();
    expect(within(items[0]).getByText('Win: iPhone XR')).toBeInTheDocument();
    expect(within(items[0]).getByText('Live now')).toBeInTheDocument();
    expect(within(items[1]).getByText('Coming soon')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says no prize quizzes are on when the list is ready and empty', () => {
    render(<QuizPlayInAppPanel events={[]} />);

    expect(screen.getByText(/No prize quizzes are on right now/)).toBeInTheDocument();
  });

  it('announces loading while the current quizzes load', () => {
    render(<QuizPlayInAppPanel events={[]} status="loading" />);

    expect(screen.getByText('Loading current quizzes…')).toBeInTheDocument();
  });

  it('explains a failed load and retries on request', () => {
    const onRetry = vi.fn();
    render(<QuizPlayInAppPanel events={[]} onRetry={onRetry} status="error" />);

    expect(screen.getByRole('status')).toHaveTextContent(
      "We couldn't load the current quizzes."
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reload app quizzes' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

it('provides the app’s quiz route even when there is no live round', () => {
  render(<QuizPlayInAppPanel events={[]} />);
  expect(
    screen.getByRole('link', { name: 'Open SuperQuiz in the app' })
  ).toHaveAttribute('href', 'ogabassey://quiz');
});