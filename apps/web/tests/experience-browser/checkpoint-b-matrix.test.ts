import { beforeEach, expect, it, vi } from 'vitest';
import { runCaptureMatrix } from './checkpoint-b-matrix';
import { workerInput } from './checkpoint-b-worker.test-support';

const f = vi.hoisted(() => ({ launch: vi.fn(), close: vi.fn() }));
vi.mock('playwright-core', () => ({
  chromium: { launch: f.launch },
  firefox: { launch: f.launch },
  webkit: { launch: f.launch },
}));
const pair = () => ({
  ...workerInput(),
  verificationOnly: true,
  pairWidths: true,
  hostOrigin: 'https://one.example.com',
  secondHostOrigin: 'https://two.example.com',
});
beforeEach(() => {
  vi.clearAllMocks();
  f.launch.mockResolvedValue({ close: f.close });
});
it('leaves a single origin with the original capture path', async () => {
  const input = workerInput();
  const capture = vi.fn(async () => ({ status: 'passed' }));
  await expect(runCaptureMatrix(input, capture)).resolves.toEqual({
    status: 'passed',
  });
  expect(capture).toHaveBeenCalledWith(input);
  expect(f.launch).not.toHaveBeenCalled();
});
it('rejects an insecure second origin before browser startup', async () => {
  await expect(
    runCaptureMatrix(
      { ...pair(), secondHostOrigin: 'http://two.example.com' },
      vi.fn()
    )
  ).rejects.toThrow('INVALID_PRODUCTION_ORIGIN');
  expect(f.launch).not.toHaveBeenCalled();
});
it('closes the shared browser on second origin failure', async () => {
  const capture = vi
    .fn()
    .mockResolvedValueOnce({ captures: [{}, {}] })
    .mockRejectedValueOnce(Error('capture failed'));
  await expect(runCaptureMatrix(pair(), capture)).rejects.toThrow(
    'capture failed'
  );
  expect(capture).toHaveBeenCalledTimes(2);
  expect(f.launch).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
});
it('rejects incomplete width pairs without visiting the next origin', async () => {
  const capture = vi.fn(async () => ({ captures: [{}] }));
  await expect(runCaptureMatrix(pair(), capture)).rejects.toThrow(
    'INVALID_CAPTURE_PAIR'
  );
  expect(capture).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
});
