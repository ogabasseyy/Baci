import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  findReplayExposures,
  isMarkedReplayBlocked,
} from '@/lib/posthog/replay-exposure.test-support';
import { OxygenSelfieSurfaceContext } from './OxygenPaymentSurfaceContext';
import { OxygenSelfieButton } from './OxygenSelfieButton';

const url = 'https://selfie.example/verify?securityToken=SecretSelfieToken';

describe('OxygenSelfieButton', () => {
  it('links to the selfie step in a new tab', () => {
    render(<OxygenSelfieButton url={url} />);

    expect(
      screen.getByRole('link', { name: 'Continue to selfie verification' })
    ).toHaveAttribute('href', url);
  });

  it('keeps the selfie link out of a checkout recording', () => {
    render(<OxygenSelfieButton url={url} />);

    expect(findReplayExposures(document.body, ['SecretSelfieToken'])).toEqual(
      []
    );
    expect(isMarkedReplayBlocked(screen.getByRole('link'))).toBe(true);
  });

  it('opens the in-page surface when one is available', () => {
    const open = vi.fn();
    render(
      <OxygenSelfieSurfaceContext.Provider value={open}>
        <OxygenSelfieButton url={url} workflowId="workflow-1" />
      </OxygenSelfieSurfaceContext.Provider>
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Continue to selfie verification' })
    );

    expect(open).toHaveBeenCalledWith(url, 'workflow-1');
  });
});
