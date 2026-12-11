import { vi } from 'vitest';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/lib/agentic/santa-merchant-slug-header';

const cartMocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  applyNegotiatedPrice: vi.fn(),
  cart: [] as Array<{ cartItemId: string }>,
  setMerchantSlug: vi.fn(),
}));

export { cartMocks };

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

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <span aria-label={alt} data-src={src} role="img" />
  ),
}));

vi.mock('@/hooks/use-cart', () => ({
  useCart: () => ({
    addToCart: cartMocks.addToCart,
    applyNegotiatedPrice: cartMocks.applyNegotiatedPrice,
    cart: cartMocks.cart,
    cartCount: 0,
    setMerchantSlug: cartMocks.setMerchantSlug,
  }),
}));

// Mock next/font/google to prevent font loading errors in tests
vi.mock('next/font/google', () => ({
  Mountains_of_Christmas: vi.fn(() => ({
    className: 'mocked-font-class',
  })),
}));

vi.mock('./welcome-screen', () => ({
  WelcomeScreen: ({ onStart }: { onStart: () => void }) => (
    <button type="button" onClick={onStart}>
      Start chat
    </button>
  ),
}));

vi.mock('./chat-input', () => ({
  ChatInput: ({
    isLoading,
    onSendMessage,
  }: {
    isLoading: boolean;
    onSendMessage: (message: { content: string }) => void;
  }) => (
    <button
      type="button"
      disabled={isLoading}
      onClick={() => onSendMessage({ content: 'Please add my wishes' })}
    >
      Send wish
    </button>
  ),
}));

vi.mock('./chat-message', () => ({
  ChatMessage: ({
    message,
  }: {
    message: { role: 'user' | 'assistant'; content: string };
  }) => (
    <article aria-label={`${message.role} message`}>{message.content}</article>
  ),
}));

export function makeStreamingResponse(
  content: string,
  merchantSlug?: string
): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(content));
        controller.close();
      },
    }),
    {
      headers: merchantSlug
        ? { [SANTA_MERCHANT_SLUG_HEADER]: merchantSlug }
        : undefined,
      status: 200,
    }
  );
}
