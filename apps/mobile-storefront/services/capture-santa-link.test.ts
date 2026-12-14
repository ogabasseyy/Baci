import { trackEvent } from './analytics-core';
import { captureSantaLink } from './capture-santa-link';

jest.mock('./analytics-core', () => ({
  identifyUser: jest.fn(),
  resetUser: jest.fn(),
  getPostHog: jest.fn(),
  trackEvent: jest.fn(),
}));
beforeEach(() => jest.clearAllMocks());
it('recognizes campaign batches and drops arbitrary search parameters', () => {
  const params = {
    utm_source: 'ogabassey',
    utm_medium: 'email',
    utm_campaign: 'santa_2026',
    utm_content: '1a_02c0b105',
    token: 'private',
  };
  captureSantaLink(params);
  captureSantaLink({ ...params, utm_content: 'private' });
  captureSantaLink({ ...params, utm_source: 'other' });
  expect(trackEvent).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(jest.mocked(trackEvent).mock.calls)).not.toContain(
    'private'
  );
  expect(trackEvent).toHaveBeenCalledWith(
    'santa_campaign_opened',
    expect.objectContaining({ utm_content: params.utm_content }),
    { flush: true }
  );
});
