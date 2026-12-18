import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ImeiCheckerFindImei } from './imei-checker-find-imei';

describe('ImeiCheckerFindImei', () => {
  it('shows serial-specific guidance without phone dialing instructions', () => {
    render(<ImeiCheckerFindImei identifier="serial" />);
    expect(
      screen.getByText('How to find your serial number:')
    ).toBeInTheDocument();
    expect(screen.queryByText('Dial *#06#')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Copy the 15-digit number')
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Check device settings or the original packaging')
    ).toBeInTheDocument();
  });

  it('renders IMEI lookup instructions with themed step markers', () => {
    render(<ImeiCheckerFindImei />);

    expect(screen.getByText('How to find your IMEI:')).toBeInTheDocument();
    expect(screen.getByText('Dial *#06#')).toBeInTheDocument();
    expect(screen.getByText('Copy the 15-digit number')).toBeInTheDocument();
    expect(screen.getByText('Paste above & verify')).toBeInTheDocument();
    expect(screen.getByText('1')).toHaveClass(
      'bg-[var(--store-primary)]/10',
      'text-store-primary'
    );
    expect(screen.getByText('1')).not.toHaveClass(
      'text-[var(--store-primary)]'
    );
  });
});
