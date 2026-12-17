import { expect, it } from 'vitest';
import { OGABASSEY_ARCHIVE_EXCLUSIONS } from './ogabassey-archive-exclusions';

it('restricts archive exclusions to the twelve audited Ogabassey products', () => {
  expect(OGABASSEY_ARCHIVE_EXCLUSIONS).toEqual(
    new Set([
      '671be51d-5bc8-4bf8-9db1-442f53ca5cfa', // audit #1234
      'dacf3c13-360c-4f77-b01d-c7a284a3c93c', // audit #1893
      'edb93048-b84a-42c7-926b-8863590f5e20', // audit #1083
      '17c3718f-d56a-40ce-8ab0-eb153e55493a', // audit #1107
      '314b033e-8338-4b01-8ed4-c0054ab721d7', // audit #1502
      '57bc250a-ffc2-4193-afc1-c6682e35c514', // audit #1597
      '29f0e888-f64f-4c14-97b9-d4f08f9a4580', // audit #1474
      '2d7c5d1b-a6af-40cc-839f-4e77b583598a', // audit #1484
      'c7734975-b580-468a-a7e3-b2487eb3d6df', // audit #1205
      '7d87c536-54ce-41ff-b211-3baa963bbbca', // audit #438
      '91c5141c-f533-4502-8f82-20a6514dc251', // audit #494
      'e2c6ff68-9c1e-45f3-a4bf-25c5e0a8ca54', // audit #1099
    ])
  );
});
