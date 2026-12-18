import { chatProductRouteIdSchema } from './chat-product-route-id';

it.each([
  '550e8400-e29b-41d4-a716-446655440000',
  '550E8400-E29B-41D4-A716-446655440000',
  '00000000-0000-0000-0000-000000000000',
])('accepts a canonical GUID route segment: %s', (value) => {
  expect(chatProductRouteIdSchema.parse(value)).toBe(value);
});

it.each([
  '',
  'iphone-11',
  '550e8400e29b41d4a716446655440000',
  '550e8400-e29b-41d4-a716-44665544000',
  '550e8400-e29b-41d4-a716-4466554400000',
  '550e8400-e29b-41d4-a716-44665544000g',
  '../550e8400-e29b-41d4-a716-446655440000',
  '550e8400-e29b-41d4-a716-446655440000 ',
])('rejects an invalid or out-of-bounds route ID: %s', (value) => {
  expect(chatProductRouteIdSchema.safeParse(value).success).toBe(false);
});
