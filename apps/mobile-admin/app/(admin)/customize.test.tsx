import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CustomizeScreen from './customize';

const refetch = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useMerchant', () => ({
  useMerchant: () => ({ error: Error('offline'), refetch }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'qa' } }) }));
vi.mock('@/components/customize/DraftSelector', () => ({
  DraftSelector: () => null,
}));
vi.mock('@/components/customize/PageEditor', () => ({
  PageEditor: () => null,
}));
vi.mock('react-native', () => ({
  ActivityIndicator: () => null,
  Button: ({ onPress, title }: { onPress: () => void; title: string }) => (
    <button type="button" onClick={onPress}>
      {title}
    </button>
  ),
}));
afterEach(() => {
  vi.unstubAllEnvs();
});
it('offers a retry when loading the merchant failed', () => {
  vi.stubEnv('EXPO_PUBLIC_MOBILE_DRAFT', 'true');
  render(<CustomizeScreen />);
  fireEvent.click(screen.getByText('Retry loading your store'));
  expect(refetch).toHaveBeenCalledOnce();
});
