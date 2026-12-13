import z from 'zod';
import { sanitizeText } from '@/lib/sanitize-core';

export const registeredAddressFormSchema = z
  .object({
    street: z
      .string()
      .trim()
      .max(255, 'Street address must be 255 characters or fewer.')
      .transform((value) => sanitizeText(value))
      .default(''),
    city: z
      .string()
      .trim()
      .max(255, 'City must be 255 characters or fewer.')
      .transform((value) => sanitizeText(value))
      .default(''),
    state: z
      .string()
      .trim()
      .max(255, 'State must be 255 characters or fewer.')
      .transform((value) => sanitizeText(value))
      .default(''),
    postal_code: z
      .string()
      .trim()
      .max(32, 'Postal code must be 32 characters or fewer.')
      .transform((value) => sanitizeText(value))
      .default(''),
    country: z
      .string()
      .trim()
      .max(100, 'Address country must be 100 characters or fewer.')
      .transform((value) => sanitizeText(value))
      .default(''),
  })
  .default({
    street: '',
    city: '',
    state: '',
    postal_code: '',
    country: '',
  });

export const siteTitleFormSchema = z
  .string()
  .trim()
  .max(60, 'Storefront title must be 60 characters or fewer.')
  .transform((value) => sanitizeText(value))
  .default('');

export const siteTaglineFormSchema = z
  .string()
  .trim()
  .max(90, 'Store tagline must be 90 characters or fewer.')
  .transform((value) => sanitizeText(value))
  .default('');

export const socialMediaTwitterFormSchema = z
  .string()
  .trim()
  .max(255, 'X (Twitter) handle must be 255 characters or fewer.')
  .transform((value) => sanitizeText(value))
  .default('');
