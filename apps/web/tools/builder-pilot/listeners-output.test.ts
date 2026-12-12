// @vitest-environment node
import { expect, it } from 'vitest';
import {
  authHost,
  executionHost,
  get,
  openFixture,
  originKey,
} from './listeners.test-support';

const doc = `/resource/${'a'.repeat(64)}/index.html`;
const relay = { 'x-baci-execution-origin-key': originKey };
const iframe = {
  ...relay,
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'iframe',
  'sec-fetch-site': 'cross-site',
};

it('admits private output for authenticated relay traffic and permitted browser contexts', async () => {
  const { output, deps, close } = await openFixture();
  try {
    for (const method of ['GET', 'HEAD']) {
      const unsigned = await get(output.port, executionHost, doc, method);
      expect(unsigned).toMatchObject({ status: 404, body: '' });
      expect(unsigned.headers).not.toHaveProperty('content-type');
    }
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          'x-baci-execution-origin-key': 'B'.repeat(43),
        })
      ).status
    ).toBe(404);
    expect(
      (await get(output.port, executionHost, doc, 'GET', relay)).status
    ).toBe(404);
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          ...iframe,
          'sec-fetch-dest': 'document',
        })
      ).status
    ).toBe(404);
    expect(deps.pilot.deliver).not.toHaveBeenCalled();
    const file = await get(output.port, executionHost, doc, 'GET', {
      ...iframe,
      origin: 'null',
    });
    expect(file).toMatchObject({ status: 200, body: 'GET' });
    expect(
      deps.pilot.deliver.mock.calls[0][0].headers.has(
        'x-baci-execution-origin-key'
      )
    ).toBe(false);
    expect(file.headers).not.toHaveProperty('set-cookie');
    expect(deps.pilot.deliver.mock.calls[0][0].headers.get('origin')).toBe(
      'null'
    );
    expect(
      await get(output.port, executionHost, doc, 'HEAD', relay)
    ).toMatchObject({
      status: 404,
      body: '',
    });
    expect(
      await get(output.port, executionHost, doc, 'HEAD', iframe)
    ).toMatchObject({
      status: 200,
      body: '',
    });
    expect(
      (await get(output.port, executionHost, `${doc}?cache=1`, 'GET', relay))
        .status
    ).toBe(404);
    expect((await get(output.port, authHost, doc, 'GET', relay)).status).toBe(
      404
    );
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          ...relay,
          cookie: 'session=hidden',
        })
      ).status
    ).toBe(404);
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          ...relay,
          authorization: 'Bearer opaque',
        })
      ).status
    ).toBe(404);
    const asset = doc.replace('index.html', 'assets/example');
    for (const [mode, destination, origin] of [
      ['no-cors', 'image', {}],
      ['cors', 'font', { origin: 'null' }],
    ] as const) {
      expect(
        (
          await get(output.port, executionHost, asset, 'GET', {
            ...relay,
            ...origin,
            'sec-fetch-mode': mode,
            'sec-fetch-dest': destination,
            'sec-fetch-site': 'cross-site',
          })
        ).status
      ).toBe(200);
    }
    expect(deps.pilot.deliver).toHaveBeenCalledTimes(4);
  } finally {
    await close();
  }
});
