import { expect, it } from 'vitest';
import {
  categoryPaginationRewrite,
  isPaginatedCategory,
} from './ogabassey-category-pagination';

it.each([
  'accessories',
  'gaming',
  'wearables',
  'smartphones',
  'laptops',
  'playstation-4',
  'nintendo-switch-2',
])('shares %s between the route and rewrite', (category) => {
  expect(isPaginatedCategory(category)).toBe(true);
  expect(categoryPaginationRewrite.source).toContain(category);
});
it.each([
  '',
  'blog',
  'gift-cards',
  'accessories/cable',
  'constructor',
  'phones',
])('excludes %s', (category) => {
  expect(isPaginatedCategory(category)).toBe(false);
});
