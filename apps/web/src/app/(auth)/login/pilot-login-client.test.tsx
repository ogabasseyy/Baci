import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PilotLoginClient } from './pilot-login-client';

const signInWithPassword = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signInWithPassword } }),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', window.location.pathname);
  signInWithPassword.mockReset();
});

function submit() {
  render(<PilotLoginClient redirectTo="#private-preview" />);
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'owner@example.test' },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'synthetic' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

it('waits for a session before returning to the requested preview', async () => {
  signInWithPassword.mockResolvedValue({ data: { session: {} }, error: null });
  submit();
  expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
  expect(signInWithPassword).toHaveBeenCalledWith({
    email: 'owner@example.test',
    password: 'synthetic',
  });
  await waitFor(() => expect(window.location.hash).toBe('#private-preview'));
});

it.each([
  { data: { session: null }, error: null },
  { data: { session: null }, error: { message: 'internal provider detail' } },
])('keeps the owner on the form and permits retry without a session (%#)', async (result) => {
  signInWithPassword.mockResolvedValue(result);
  submit();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Unable to sign in. Check your email and password.'
  );
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  expect(window.location.hash).toBe('');
});
