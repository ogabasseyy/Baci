import { act, render, screen } from '@testing-library/react-native';
import { OxygenVerificationProgress } from './OxygenVerificationProgress';

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));
it('shows slow bank guidance only during an extended eligibility read', () => {
  jest.useFakeTimers();
  try {
    const view = render(<OxygenVerificationProgress operation="eligibility" />);
    act(() => {
      jest.advanceTimersByTime(39999);
    });
    expect(screen.queryByText(/still checking your bank details/)).toBeNull();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.getByText(/still checking your bank details/)).toBeTruthy();
    view.rerender(<OxygenVerificationProgress operation="nin" />);
    act(() => {
      jest.advanceTimersByTime(40000);
    });
    expect(screen.getByText('Validating your NIN')).toBeTruthy();
    expect(screen.queryByText(/still checking your bank details/)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
