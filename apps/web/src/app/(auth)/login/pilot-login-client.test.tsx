import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PilotLoginClient } from './pilot-login-client';

const { signInWithPassword, signInWithOtp, verifyOtp } = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { signInWithPassword, signInWithOtp, verifyOtp },
  }),
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', window.location.pathname);
  vi.resetAllMocks();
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

it('excludes both credentials from native form submission before hydration', () => {
  render(<PilotLoginClient redirectTo="#private-preview" />);
  const email = screen.getByLabelText<HTMLInputElement>('Email');
  const password = screen.getByLabelText<HTMLInputElement>('Password');
  fireEvent.change(email, { target: { value: 'owner@example.test' } });
  fireEvent.change(password, { target: { value: 'synthetic' } });
  const form = email.form;
  if (!form) throw Error('Expected a login form');
  expect(password.form).toBe(form);
  expect(form.method).toBe('post');
  expect(Array.from(new FormData(form).entries())).toEqual([]);
});

function requestEmailCode() {
  render(<PilotLoginClient redirectTo="#private-preview" />);
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'merchant@example.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Use an email code' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
}

it('sends a code for an existing account and returns only after OTP verification', async () => {
  signInWithOtp.mockResolvedValue({ error: null });
  verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });

  requestEmailCode();
  expect(signInWithOtp).toHaveBeenCalledWith({
    email: 'merchant@example.test',
    options: { shouldCreateUser: false },
  });
  const code = await screen.findByLabelText<HTMLInputElement>('Code');
  expect(
    screen.getByText('Enter the code sent to merchant@example.test.')
  ).toBeVisible();
  expect(window.location.hash).toBe('');
  expect(code).toHaveAttribute('autocomplete', 'one-time-code');
  fireEvent.change(code, { target: { value: '123456' } });
  if (!code.form) throw Error('Expected a verification form');
  expect(Array.from(new FormData(code.form).entries())).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
  expect(verifyOtp).toHaveBeenCalledWith({
    email: 'merchant@example.test',
    token: '123456',
    type: 'email',
  });
  await waitFor(() => expect(window.location.hash).toBe('#private-preview'));
  expect(signInWithPassword).not.toHaveBeenCalled();
});

it('allows retry when code verification does not establish a session', async () => {
  signInWithOtp.mockResolvedValue({ error: null });
  verifyOtp.mockResolvedValue({ data: { session: null }, error: null });
  requestEmailCode();
  const code = await screen.findByLabelText('Code');
  fireEvent.change(code, { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Unable to verify this code.'
  );
  expect(screen.getByRole('button', { name: 'Verify code' })).toBeEnabled();
  expect(window.location.hash).toBe('');
});
