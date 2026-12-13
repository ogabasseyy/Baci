import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnboardingAccountShell } from './OnboardingAccountShell';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockSignOut = vi.fn();
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: mockSignOut } }),
}));
vi.mock('@/components/logo', () => ({ Logo: () => <span>Baci</span> }));
describe('OnboardingAccountShell', () => {
  it('keeps sign-out available without displaying an incomplete account label', () => {
    render(
      <OnboardingAccountShell user={{}} busy={false}>
        Setup
      </OnboardingAccountShell>
    );
    expect(screen.queryByText(/signed in as/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });
  it('offers login instead of sign-out for anonymous setup', () => {
    render(
      <OnboardingAccountShell user={null} busy={false}>
        Setup
      </OnboardingAccountShell>
    );
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login'
    );
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem('baci_onboarding_entry');
    sessionStorage.removeItem('baci_onboarding_entry');
  });

  it('signs out only this browser, clears setup defaults and returns to login', async () => {
    const replace = vi.fn();
    mockSignOut.mockResolvedValueOnce({ error: null });
    render(
      <OnboardingAccountShell user={{ email: 'ada@example.com' }} busy={false}>
        Setup
      </OnboardingAccountShell>
    );
    const button = await screen.findByRole('button', { name: 'Sign out' });
    vi.stubGlobal('location', { replace });
    sessionStorage.setItem('baci_onboarding_entry', 'old');
    localStorage.setItem('baci_onboarding_entry', 'old');
    fireEvent.click(button);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(sessionStorage.getItem('baci_onboarding_entry')).toBeNull();
    expect(localStorage.getItem('baci_onboarding_entry')).toBeNull();
  });

  it('allows retry without losing setup when sign-out fails', async () => {
    mockSignOut.mockResolvedValueOnce({ error: new Error('offline') });
    render(
      <OnboardingAccountShell user={{ email: 'ada@example.com' }} busy={false}>
        Setup
      </OnboardingAccountShell>
    );
    const button = await screen.findByRole('button', { name: 'Sign out' });
    sessionStorage.setItem('baci_onboarding_entry', 'old');
    fireEvent.click(button);
    expect(await screen.findByText(/could not sign out/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    expect(sessionStorage.getItem('baci_onboarding_entry')).toBe('old');
  });
});
