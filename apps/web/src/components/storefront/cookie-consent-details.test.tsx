import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CookieConsentDetails } from './cookie-consent-details';

vi.mock('@/components/themed', () => ({
  ThemedButton: ({
    children,
    onClick,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));

describe('CookieConsentDetails', () => {
  it('updates preference toggles and invokes close/save handlers', () => {
    const closeDetailsRef = createRef<HTMLButtonElement>();
    const onCloseDetails = vi.fn();
    const onSavePreferences = vi.fn();
    const setPreferences = vi.fn();

    render(
      <CookieConsentDetails
        closeDetailsRef={closeDetailsRef}
        id="cookie-test"
        onCloseDetails={onCloseDetails}
        onSavePreferences={onSavePreferences}
        preferences={{
          necessary: true,
          functional: false,
          analytics: true,
          marketing: false,
        }}
        setPreferences={setPreferences}
      />
    );

    const functionalCheckbox = screen.getByLabelText(/Functional/i);
    fireEvent.click(functionalCheckbox);
    expect(setPreferences).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Close details'));
    expect(onCloseDetails).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));
    expect(onSavePreferences).toHaveBeenCalledTimes(1);
  });
});
