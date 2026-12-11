import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('./holiday-chat-link', () => ({ HolidayChatLink: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/ogabassey',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({ basePath: '/ogabassey' }),
}));
vi.mock('@/hooks/cart', () => ({
  useCart: () => ({ isCartOpen: false, addToCart: vi.fn() }),
}));
vi.mock('../../providers/v2-theme-context', () => ({
  useV2Theme: vi.fn(() => ({ theme: 'standard', setTheme: vi.fn(), toggleTheme: vi.fn() })),
}));
vi.mock('./use-ogabassey-chat', () => ({
  useOgabasseyChat: () => ({
    isOpen: true,
    setIsOpen: vi.fn(),
    messages: [],
    input: '',
    setInput: vi.fn(),
    isLoading: false,
    proactiveMsg: null,
    setProactiveMsg: vi.fn(),
    messagesEndRef: { current: null },
    handleSend: vi.fn(),
    handleSubmit: vi.fn(),
    handleAddSantaWishToCart: vi.fn(),
  }),
}));

import { useV2Theme } from '../../providers/v2-theme-context';
import { ChatWidget } from './ChatWidget';

it('does not claim a provider or online status without a live health check', () => {
  render(<ChatWidget />);
  expect(screen.queryByText('Online')).toBeNull();
  expect(screen.queryByText(/Powered by Google Gemini/)).toBeNull();
  expect(screen.getByText('Shopping assistant')).toBeDefined();
});

it('credits Ekaette and names Santa during December shopping before wishes open', () => {
  render(<ChatWidget holidayCampaignHref="/santa" holidayPhase="coming" />);
  expect(screen.getByRole('heading', { name: 'Santa' })).toHaveTextContent('Santa');
  expect(screen.getByText('Powered by Ekaette')).toBeInTheDocument();
  expect(screen.queryByPlaceholderText(/wish/i)).toBeNull();
});

it('renders the Santa header and avatar in the Santa theme', () => {
  vi.mocked(useV2Theme).mockReturnValueOnce({
    theme: 'santa',
    setTheme: vi.fn(),
    toggleTheme: vi.fn(),
  });
  render(<ChatWidget />);
  expect(screen.getByRole('heading', { name: 'Santa' })).toBeInTheDocument();
  const avatar = screen.getByRole('img', { name: 'Santa' });
  expect(avatar).toHaveAttribute('width', '36');
  expect(avatar).toHaveAttribute('height', '36');
});
