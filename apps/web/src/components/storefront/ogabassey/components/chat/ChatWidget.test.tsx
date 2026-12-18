import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRouterPush = vi.fn();

// Mock heavy dependencies before any imports
vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/ogabassey'),
  useRouter: vi.fn(() => ({ push: mockRouterPush })),
}));

vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: vi.fn(() => ({ basePath: '/ogabassey' })),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: vi.fn(() => ({
    isCartOpen: false,
    addToCart: vi.fn(),
    setIsCartOpen: vi.fn(),
  })),
}));

vi.mock('../../providers/v2-theme-context', () => ({
  useV2Theme: vi.fn(() => ({
    theme: 'standard',
    setTheme: vi.fn(),
    toggleTheme: vi.fn(),
  })),
}));

vi.mock('./use-ogabassey-chat', async () => {
  const { createMockOgabasseyChat } = await import(
    './chat-widget.test-support'
  );
  return {
    useOgabasseyChat: vi.fn(() => createMockOgabasseyChat()),
  };
});

import {useMerchantSafe} from '@/hooks/merchant';
import { useCart } from '@/hooks/cart';
import { useV2Theme } from '../../providers/v2-theme-context';
import { ChatWidget } from './ChatWidget';
import { createMockOgabasseyChat } from './chat-widget.test-support';
import { useOgabasseyChat } from './use-ogabassey-chat';

function getChatAnchor(container: HTMLElement) {
  const anchor = container.querySelector('.ogabassey-chat-anchor');
  expect(anchor).not.toBeNull();
  return anchor as HTMLElement;
}

describe('ChatWidget - toggle button', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Reset to default mock values
    vi.mocked(useCart).mockReturnValue({
      isCartOpen: false,
      addToCart: vi.fn(),
      setIsCartOpen: vi.fn(),
    } as unknown as ReturnType<typeof useCart>);

    vi.mocked(useV2Theme).mockReturnValue({
      theme: 'standard',
      setTheme: vi.fn(),
      toggleTheme: vi.fn(),
    });

    vi.mocked(useOgabasseyChat).mockReturnValue(createMockOgabasseyChat());
  });

  it('renders the toggle button with aria-label "Toggle chat"', () => {
    render(<ChatWidget />);
    const button = screen.getByRole('button', { name: 'Toggle chat' });
    expect(button).toBeDefined();
  });

  it('renders the AI badge on the toggle button', () => {
    render(<ChatWidget />);
    expect(screen.getByText('AI')).toBeDefined();
  });

  it('does not render chat window when isOpen is false', () => {
    render(<ChatWidget />);
    expect(screen.queryByText('Ogabassey AI')).toBeNull();
  });

  it('calls setIsOpen when toggle button is clicked', async () => {
    const setIsOpen = vi.fn();
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ setIsOpen })
    );

    const user = userEvent.setup();
    render(<ChatWidget />);
    const button = screen.getByRole('button', { name: 'Toggle chat' });
    await user.click(button);
    expect(setIsOpen).toHaveBeenCalledWith(true);
  });

  it('opens immediately when mounted with openOnMount', async () => {
    const setIsOpen = vi.fn();
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ setIsOpen })
    );

    render(<ChatWidget openOnMount />);

    expect(setIsOpen).toHaveBeenCalledWith(true);
  });

  it('keeps the widget mounted but hidden when cart is open', () => {
    vi.mocked(useCart).mockReturnValue({
      isCartOpen: true,
      addToCart: vi.fn(),
      setIsCartOpen: vi.fn(),
    } as unknown as ReturnType<typeof useCart>);

    const { container } = render(<ChatWidget />);
    const anchor = getChatAnchor(container);

    expect(anchor).toHaveClass('ogabassey-chat-anchor--hidden');
    expect(anchor).toHaveAttribute('data-mobile-offset', 'default');
    expect(
      screen.getByRole('button', { name: 'Toggle chat' })
    ).toBeInTheDocument();
  });
});

describe('ChatWidget - chat window when open', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useCart).mockReturnValue({
      isCartOpen: false,
      addToCart: vi.fn(),
      setIsCartOpen: vi.fn(),
    } as unknown as ReturnType<typeof useCart>);

    vi.mocked(useV2Theme).mockReturnValue({
      theme: 'standard',
      setTheme: vi.fn(),
      toggleTheme: vi.fn(),
    });
  });

  it('focuses the open panel and returns focus to the launcher on Escape', async () => {
    const defaultState = vi.mocked(useOgabasseyChat).getMockImplementation();
    vi.mocked(useOgabasseyChat).mockImplementation((options) => {
      const [isOpen, setIsOpen] = useState(false);
      return { ...defaultState!(options), isOpen, setIsOpen };
    });

    try {
      const user = userEvent.setup();
      render(<ChatWidget openOnMount />);
      const dialog = screen.getByRole('dialog', { name: 'Ogabassey AI' });
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
      await user.keyboard('{Escape}');

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Toggle chat' })).toHaveFocus();
      expect(screen.getByRole('button', { name: 'Toggle chat' })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
    } finally {
      vi.mocked(useOgabasseyChat).mockImplementation(defaultState!);
    }
  });

  it('deep-links to the storefront /repairs page when the repair-quote chip is clicked', async () => {
    const handleSend = vi.fn();
    const setIsOpen = vi.fn();
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ isOpen: true, setIsOpen, handleSend })
    );

    const user = userEvent.setup();
    render(<ChatWidget />);

    await user.click(screen.getByRole('button', { name: 'Repair quote' }));

    expect(mockRouterPush).toHaveBeenCalledWith('/ogabassey/repairs');
    expect(setIsOpen).toHaveBeenCalledWith(false);
    expect(handleSend).not.toHaveBeenCalled();
  });

  it('sends the label as a chat message for non-navigation chips', async () => {
    const handleSend = vi.fn();
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ isOpen: true, handleSend })
    );

    const user = userEvent.setup();
    render(<ChatWidget />);

    await user.click(screen.getByRole('button', { name: 'Track my order' }));

    expect(handleSend).toHaveBeenCalledWith('Track my order');
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it('renders "Ogabassey AI" header when chat is open in standard mode', () => {
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ isOpen: true })
    );

    render(<ChatWidget />);
    expect(screen.getByText('Ogabassey AI')).toBeDefined();
  });

  it('renders close button inside chat window', () => {
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ isOpen: true })
    );

    render(<ChatWidget />);
    const closeBtn = screen.getByRole('button', { name: 'Close chat' });
    expect(closeBtn).toBeDefined();
  });

  it('calls setIsOpen(false) when close button is clicked', async () => {
    const setIsOpen = vi.fn();
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ isOpen: true, setIsOpen })
    );

    const user = userEvent.setup();
    render(<ChatWidget />);
    const closeBtn = screen.getByRole('button', { name: 'Close chat' });
    await user.click(closeBtn);
    expect(setIsOpen).toHaveBeenCalledWith(false);
  });

  it('renders messages from the hook', () => {
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({
        isOpen: true,
        messages: [
          { role: 'model', text: 'Hello! How can I help you today?' },
          { role: 'user', text: 'I need a new phone.' },
        ],
      })
    );

    render(<ChatWidget />);
    expect(screen.getByText('Hello! How can I help you today?')).toBeDefined();
    expect(screen.getByText('I need a new phone.')).toBeDefined();
  });

  it('shows loading indicator when isLoading is true', () => {
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ isOpen: true, isLoading: true })
    );

    const { container } = render(<ChatWidget />);
    // Loading dots are rendered as span elements with animate-bounce class
    const bouncingDots = container.querySelectorAll('.animate-bounce');
    expect(bouncingDots.length).toBeGreaterThan(0);
  });

});

describe('ChatWidget - proactive nudge bubble', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useCart).mockReturnValue({
      isCartOpen: false,
      addToCart: vi.fn(),
      setIsCartOpen: vi.fn(),
    } as unknown as ReturnType<typeof useCart>);

    vi.mocked(useV2Theme).mockReturnValue({
      theme: 'standard',
      setTheme: vi.fn(),
      toggleTheme: vi.fn(),
    });
  });

  it('renders proactive message bubble when proactiveMsg is set and chat is closed', () => {
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({ proactiveMsg: 'Looking for a new phone?' })
    );

    render(<ChatWidget />);
    expect(screen.getByText('Looking for a new phone?')).toBeDefined();
  });

  it('does not render proactive bubble when proactiveMsg is null', () => {
    vi.mocked(useOgabasseyChat).mockReturnValue(createMockOgabasseyChat());

    render(<ChatWidget />);
    expect(screen.queryByText('Looking for a new phone?')).toBeNull();
  });

  it('calls setProactiveMsg(null) when the dismiss button on the nudge bubble is clicked', async () => {
    const setProactiveMsg = vi.fn();
    vi.mocked(useOgabasseyChat).mockReturnValue(
      createMockOgabasseyChat({
        proactiveMsg: 'Check out our deals!',
        setProactiveMsg,
      })
    );

    const user = userEvent.setup();
    render(<ChatWidget />);

    await user.click(
      screen.getByRole('button', { name: 'Dismiss chat suggestion' })
    );
    expect(setProactiveMsg).toHaveBeenCalledWith(null);
  });
});

it('keeps ordinary support for catalog stores using a seasonal theme',()=>{
  vi.mocked(useMerchantSafe).mockReturnValue({merchant:{slug:'catalog-store'},basePath:'/catalog-store'} as unknown as ReturnType<typeof useMerchantSafe>);
  vi.mocked(useV2Theme).mockReturnValue({theme:'santa',setTheme:vi.fn(),toggleTheme:vi.fn()});
  render(<ChatWidget/>);
  expect(useOgabasseyChat).toHaveBeenLastCalledWith(expect.objectContaining({isSanta:false,storefrontSlug:'catalog-store'}));
});
