// @vitest-environment node
import { expect, it } from 'vitest';
import {
  activity,
  actor,
  buildId,
  merchantId,
  owner,
  req,
  user,
} from './preview-session.test-support';
import { GET } from './route';

it.each([
  0, 502, 503, 504,
])('rechecks a transient binding read once (%i)', async (status) => {
  user.mockResolvedValue({ data: { user: { id: actor } } });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  activity.mockResolvedValueOnce({
    error: { message: 'offline' },
    status,
    data: null,
  });
  const response = await GET(
    req('GET', `?merchantId=${merchantId}&bindingId=${buildId}`)
  );
  expect(await response.json()).toEqual({ active: true });
  expect(activity).toHaveBeenCalledTimes(2);
  expect(owner).toHaveBeenCalledTimes(2);
});
it.each([
  200, 401, 403, 429, 503,
])('fails closed on inactive, denied or persistently unavailable binding (%i)', async (status) => {
  user.mockResolvedValue({ data: { user: { id: actor } } });
  owner.mockResolvedValue({ merchantId, staffAccess: { isOwner: true } });
  activity.mockResolvedValue({
    error: status === 200 ? null : { message: 'unavailable' },
    status,
    data: false,
  });
  const response = await GET(
    req('GET', `?merchantId=${merchantId}&bindingId=${buildId}`)
  );
  expect(await response.json()).toEqual({ active: false });
  expect(activity).toHaveBeenCalledTimes(status === 503 ? 2 : 1);
});
