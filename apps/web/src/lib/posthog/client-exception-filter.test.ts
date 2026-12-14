import { describe, expect, it } from 'vitest';
import { sanitizePostHogCapture } from './client-config';
import { shouldSuppressClientException } from './client-exception-filter';

describe('shouldSuppressClientException', () => {
  it.each([
    'Non-Error promise rejection captured with value: Object Not Found Matching Id:1, MethodName:update, ParamCount:4',
    'Non-Error promise rejection captured with value: Object Not Found Matching Id:2, MethodName:update, ParamCount:4',
  ])('drops synthetic zero-frame Outlook SafeLinks bridge rejection: %s', (value) => {
    const properties = {
      $browser: 'Chrome',
      $browser_version: 154,
      $exception_list: [
        {
          id: 'exc-1',
          type: 'UnhandledRejection',
          value,
          mechanism: {
            exception_id: 0,
            handled: false,
            synthetic: true,
            type: 'generic',
          },
        },
      ],
    };

    expect(shouldSuppressClientException(properties)).toBe(true);
    expect(
      sanitizePostHogCapture({
        uuid: 'event-bridge-1',
        event: '$exception',
        properties,
      })
    ).toBeNull();
  });

  it('drops synthetic bridge rejection when stacktrace.frames is empty', () => {
    expect(
      shouldSuppressClientException({
        $exception_list: [
          {
            type: 'UnhandledRejection',
            value:
              'Non-Error promise rejection captured with value: Object Not Found Matching Id:3, MethodName:update, ParamCount:4',
            mechanism: { handled: false, synthetic: true, type: 'generic' },
            stacktrace: { frames: [] },
          },
        ],
      })
    ).toBe(true);
  });

  it('keeps bridge rejection visible if synthetic is false or missing', () => {
    expect(
      shouldSuppressClientException({
        $exception_list: [
          {
            type: 'UnhandledRejection',
            value:
              'Non-Error promise rejection captured with value: Object Not Found Matching Id:2, MethodName:update, ParamCount:4',
            mechanism: { handled: false, synthetic: false, type: 'generic' },
          },
        ],
      })
    ).toBe(false);

    expect(
      shouldSuppressClientException({
        $exception_list: [
          {
            type: 'UnhandledRejection',
            value:
              'Non-Error promise rejection captured with value: Object Not Found Matching Id:2, MethodName:update, ParamCount:4',
          },
        ],
      })
    ).toBe(false);
  });

  it('keeps bridge rejection visible when app stack frames are present', () => {
    expect(
      shouldSuppressClientException({
        $exception_list: [
          {
            type: 'UnhandledRejection',
            value:
              'Non-Error promise rejection captured with value: Object Not Found Matching Id:2, MethodName:update, ParamCount:4',
            mechanism: { handled: false, synthetic: true, type: 'generic' },
            stacktrace: {
              frames: [{ filename: 'app.js', function: 'handleClick' }],
            },
          },
        ],
      })
    ).toBe(false);
  });

  it('keeps exception visible if $exception_list also contains a real app error', () => {
    expect(
      shouldSuppressClientException({
        $exception_list: [
          {
            type: 'UnhandledRejection',
            value:
              'Non-Error promise rejection captured with value: Object Not Found Matching Id:2, MethodName:update, ParamCount:4',
            mechanism: { handled: false, synthetic: true, type: 'generic' },
          },
          {
            type: 'TypeError',
            value: 'Cannot read properties of undefined',
            mechanism: { handled: false, synthetic: false, type: 'generic' },
          },
        ],
      })
    ).toBe(false);
  });

  it('keeps unrelated synthetic unhandled rejections actionable', () => {
    expect(
      shouldSuppressClientException({
        $exception_list: [
          {
            type: 'UnhandledRejection',
            value:
              'Non-Error promise rejection captured with value: Request aborted',
            mechanism: { handled: false, synthetic: true, type: 'generic' },
          },
        ],
      })
    ).toBe(false);
  });
});
