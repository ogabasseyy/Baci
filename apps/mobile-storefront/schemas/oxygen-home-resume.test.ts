import { oxygenHomeResumeSchema } from './oxygen-home-resume';

describe('Oxygen Home resume response', () => {
  it('accepts the UUID used by the saved checkout route', () => {
    const data = {
      orderId: '31cd30e7-aa70-46ac-b0f1-f895213691c1',
      needsBankLink: true,
    };
    expect(oxygenHomeResumeSchema.parse(data)).toEqual(data);
  });

  it.each([
    { orderId: 'invalid', needsBankLink: true },
    { orderId: '00000000-0000-0000-0000-000000000123', needsBankLink: true },
    { orderId: '31cd30e7-aa70-46ac-b0f1-f895213691c1', needsBankLink: 'true' },
    { orderId: '31cd30e7-aa70-46ac-b0f1-f895213691c1' },
  ])('rejects invalid saved-order data', (data) => {
    expect(oxygenHomeResumeSchema.safeParse(data).success).toBe(false);
  });
});
