import { describe, expect, it } from 'vitest';
import { redactOxygenDiagnosticText } from './redact-diagnostic';

describe('redactOxygenDiagnosticText', () => {
  it('redacts full Authorization Basic and Bearer credentials without leaking secrets', () => {
    const output = redactOxygenDiagnosticText(
      'Policy rejected Authorization: Basic dXNlcjpwYXNz and Authorization: Bearer secret123',
      {}
    );
    expect(output).not.toContain('dXNlcjpwYXNz');
    expect(output).not.toContain('secret123');
    expect(output).toBe(
      'Policy rejected credential [redacted] and credential [redacted]'
    );
  });

  it('preserves plain English messages using the word Basic without an authorization header', () => {
    expect(redactOxygenDiagnosticText('Basic account check failed', {})).toBe(
      'Basic account check failed'
    );
  });

  it('scrubs Basic credentials before literal payload matching splits the auth scheme', () => {
    const output = redactOxygenDiagnosticText(
      'Policy rejected Authorization: Basic dXNlcjpwYXNz at Basic Street',
      { address: 'Basic Street' }
    );
    expect(output).not.toContain('dXNlcjpwYXNz');
    expect(output).toBe('Policy rejected credential [redacted] at [redacted]');
  });
});
