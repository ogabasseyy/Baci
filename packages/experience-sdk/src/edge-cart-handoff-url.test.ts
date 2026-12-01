import { describe, expect, it } from 'vitest';
import { validateTrustedHandoffUrl } from './edge-cart-handoff-url';

const HID = '33333333-3333-4333-8333-333333333333';

describe('validateTrustedHandoffUrl', () => {
  it('validates canonical https://<slug>.<rootDomain>/cart#handoff=ch1...&hid=<uuid> URLs', () => {
    const res = validateTrustedHandoffUrl(
      `https://ogabassey.usebaci.com/cart#handoff=ch1.payload.sig&hid=${HID}`,
      'Ogabassey',
      'usebaci.com'
    );
    expect(res).toEqual({
      url: `https://ogabassey.usebaci.com/cart#handoff=ch1.payload.sig&hid=${HID}`,
      handoffId: HID,
      token: 'ch1.payload.sig',
    });
  });

  it('rejects untrusted hosts, non-HTTPS, credentials, query strings, wrong paths, and malformed fragments', () => {
    const invalidUrls = [
      `https://ogabassey.com/cart#handoff=ch1.a.b&hid=${HID}`,
      `http://ogabassey.usebaci.com/cart#handoff=ch1.a.b&hid=${HID}`,
      `https://user:pass@ogabassey.usebaci.com/cart#handoff=ch1.a.b&hid=${HID}`,
      `https://ogabassey.usebaci.com/checkout#handoff=ch1.a.b&hid=${HID}`,
      `https://ogabassey.usebaci.com/cart?x=1#handoff=ch1.a.b&hid=${HID}`,
      `https://ogabassey.usebaci.com/cart#handoff=bad&hid=${HID}`,
      `https://ogabassey.usebaci.com/cart#handoff=ch1.a.b&hid=not-a-uuid`,
    ];
    for (const candidate of invalidUrls) {
      expect(() =>
        validateTrustedHandoffUrl(candidate, 'ogabassey', 'usebaci.com')
      ).toThrow();
    }
  });
});
