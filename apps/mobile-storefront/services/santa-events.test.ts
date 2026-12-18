import { trackEvent } from './analytics-core';
import { santaEvents } from './santa-events';

jest.mock('./analytics-core', () => ({
  identifyUser: jest.fn(),
  resetUser: jest.fn(),
  getPostHog: jest.fn(),
  trackEvent: jest.fn(),
}));
beforeEach(() => jest.clearAllMocks());
it('records no letter content and never fails a customer action', () => {
  santaEvents.record('santa_letter_submitted', 'chat');
  expect(trackEvent).toHaveBeenCalledWith(
    'santa_letter_submitted',
    { surface: 'chat' },
    { flush: true }
  );
  jest.mocked(trackEvent).mockImplementationOnce(() => {
    throw new Error('offline');
  });
  expect(() => santaEvents.record('santa_letter_draft_saved')).not.toThrow();
});
