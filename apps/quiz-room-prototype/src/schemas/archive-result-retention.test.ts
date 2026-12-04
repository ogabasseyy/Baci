import { expect, it } from 'vitest';
import {
  archiveRetentionMarkerSchema,
  archiveRetentionPublicationMapSchema,
} from './archive-result-retention';

const marker = {
  eventStatus: 'completed',
  publishedAtMs: 1_800_000_000_000,
  publicationVersion: 'a'.repeat(64),
};

it('accepts a publication map and validates the requested terminal marker separately', () => {
  const result = archiveRetentionPublicationMapSchema.parse({
    publishedEvents: { event: marker, other: { legacy: true } },
  });
  expect(
    archiveRetentionMarkerSchema.parse(result.publishedEvents.event)
  ).toEqual(marker);
  expect(
    archiveRetentionMarkerSchema.safeParse({
      ...marker,
      eventStatus: 'cancelled',
    }).success
  ).toBe(true);
  expect(
    archiveRetentionMarkerSchema.safeParse(result.publishedEvents.other).success
  ).toBe(false);
});

it.each([
  undefined,
  null,
  [],
])('rejects an invalid publication map %#', (publishedEvents) => {
  expect(
    archiveRetentionPublicationMapSchema.safeParse({ publishedEvents }).success
  ).toBe(false);
});

it.each([
  { eventStatus: 'active' },
  { publishedAtMs: -1 },
  { publishedAtMs: 5.5 },
  { publishedAtMs: Number.MAX_SAFE_INTEGER + 1 },
  { publicationVersion: 'a'.repeat(63) },
  { publicationVersion: 'A'.repeat(64) },
])('rejects an invalid terminal marker %#', (fields) => {
  expect(
    archiveRetentionMarkerSchema.safeParse({ ...marker, ...fields }).success
  ).toBe(false);
});
