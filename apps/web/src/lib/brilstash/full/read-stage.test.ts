import { afterEach, expect, it, vi } from 'vitest';
import { fullFeedMaxAgeMs } from '../../../config/brilstash-full';
import { fullFixture } from './fixture';
import { readStage } from './read-stage';
import { stageFullCatalogue } from './stage';

afterEach(() => vi.useRealTimers());
it('admits the exact freshness interval and only permits older baselines for identity comparison', () => {
  const stage = stageFullCatalogue(fullFixture(2));
  const start = Date.parse(stage.sourceTime);
  vi.useFakeTimers();
  vi.setSystemTime(start - 1);
  expect(() => readStage(stage)).toThrow();
  expect(() => readStage(stage, false)).toThrow();
  vi.setSystemTime(start);
  expect(readStage(stage)).toEqual(stage);
  vi.setSystemTime(start + fullFeedMaxAgeMs - 1);
  expect(readStage(stage)).toEqual(stage);
  vi.setSystemTime(start + fullFeedMaxAgeMs);
  expect(() => readStage(stage)).toThrow();
  expect(readStage(stage, false)).toEqual(stage);
  expect(() => readStage({ ...stage, belowFloor: 1 }, false)).toThrow();
});
