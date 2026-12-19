import { expect, it } from 'vitest';
import { createSampleFailureCheck } from './candidate-sample-failure';

const sample = {
  frameLcpMs: 2000,
  hostLcpMs: 2000,
  frameCls: 0.1,
  hostCls: 0.1,
  contentVisible: true,
  imagesDecoded: true,
  consoleErrors: 0,
};
it('tracks slow majorities separately per metric and cell', () => {
  const fails = createSampleFailureCheck();
  expect(fails({ ...sample, hostLcpMs: 2001 })).toBe(false);
  expect(fails({ ...sample, frameLcpMs: 2001 })).toBe(false);
  expect(fails({ ...sample, hostLcpMs: 2001 })).toBe(true);
  expect(createSampleFailureCheck()(sample)).toBe(false);
});
it.each([
  { hostCls: 0.11 },
  { frameCls: null },
  { contentVisible: false },
  { imagesDecoded: false },
  { consoleErrors: 1 },
  { hostLcpMs: null },
])('rejects a decisive failure %j', (extra) => {
  expect(createSampleFailureCheck()({ ...sample, ...extra })).toBe(true);
});
