import { expect, it, vi } from 'vitest';
import { routeEdgePlayerCheckIn } from './route-edge-player-check-in';

it('only handles the check-in POST route and rejects a disabled cutover before reading a room', () => {
  const path = '/api/quiz/events/event/check-in';
  const request = new Request(`https://edge.example${path}`, {
    method: 'POST',
  });
  const env = {} as Parameters<typeof routeEdgePlayerCheckIn>[2];
  const room = vi.fn();

  expect(routeEdgePlayerCheckIn(request, '/health', env, room)).toBeNull();
  expect(() => routeEdgePlayerCheckIn(request, path, env, room)).toThrow(
    'Edge admission unavailable'
  );
  expect(room).not.toHaveBeenCalled();
});
