import { trackEvent } from '@/services/analytics-core';
import { trackOxygenJourney } from './journey-events';

jest.mock('@/services/analytics-core', () => ({
  trackEvent: jest.fn(),
}));

describe('trackOxygenJourney', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('tracks oxygen_application_ events with safe order, provider, stage, and action properties', () => {
    trackOxygenJourney('action_started', 'order-1', 'identity', 'book');

    expect(trackEvent).toHaveBeenCalledWith(
      'oxygen_application_action_started',
      {
        order_id: 'order-1',
        provider: 'oxygen',
        stage: 'identity',
        action: 'book',
      }
    );
  });

  it('omits action when not provided', () => {
    trackOxygenJourney('closed', 'order-1', 'bank');

    expect(trackEvent).toHaveBeenCalledWith('oxygen_application_closed', {
      order_id: 'order-1',
      provider: 'oxygen',
      stage: 'bank',
    });
  });
});
