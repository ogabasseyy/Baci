// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';
import { browserCapture as lifecycle } from './browser-capture';

const capture = vi.hoisted(() => vi.fn());
vi.mock('posthog-js', () => ({ default: { capture, __loaded: false } }));

it('drains buffered page views once and drops disabled views', () => {
  lifecycle.capturePostHogPageview('https://shop.example/audio');
  expect(capture).not.toHaveBeenCalled();
  lifecycle.markReady();
  lifecycle.markReady();
  expect(capture).toHaveBeenCalledOnce();
  lifecycle.setDisabled(true);
  lifecycle.capturePostHogPageview('https://shop.example/cart');
  lifecycle.setDisabled(false);
  lifecycle.start();
  expect(capture).toHaveBeenCalledOnce();
});
