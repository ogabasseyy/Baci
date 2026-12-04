import { oxygenHomeResumeSchema } from './oxygen-home-resume';

describe('Oxygen Home resume response', () => {
  it.each([
    '31cd30e7-aa70-46ac-b0f1-f895213691c1',
    '00000000-0000-0000-0000-000000000123',
  ])('accepts a PostgreSQL UUID for the saved order', (orderId) => {
    expect(
      oxygenHomeResumeSchema.parse({ orderId, needsBankLink: true })
    ).toEqual({
      orderId,
      needsBankLink: true,
    });
  });

  it.each([
    { orderId: 'invalid', needsBankLink: true },
    { orderId: '31cd30e7-aa70-46ac-b0f1-f895213691c1', needsBankLink: 'true' },
    { orderId: '31cd30e7-aa70-46ac-b0f1-f895213691c1' },
  ])('rejects invalid saved-order data', (data) => {
    expect(oxygenHomeResumeSchema.safeParse(data).success).toBe(false);
  });
});
