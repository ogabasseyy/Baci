import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { COLORS } from '@/constants/theme';
import { OnboardingChatMessageBubble } from './OnboardingChatMessageBubble';
import { createInitialConversation } from './onboarding-chat.types';

// Match admin binaries that do not register ExpoImage. Reintroducing the import fails this test.
vi.mock('expo-image', () => {
  throw new Error("Cannot find native module 'ExpoImage'");
});

vi.mock('react-native', async (original) => {
  const native = await original<typeof import('react-native')>();
  return {
    ...native,
    Image: ({
      accessibilityLabel,
      onError,
    }: {
      accessibilityLabel?: string;
      onError?: (event: { nativeEvent: { error: string } }) => void;
    }) => (
      <img
        alt={accessibilityLabel}
        src="logo-preview.png"
        onError={() =>
          onError?.({ nativeEvent: { error: 'Image failed to load' } })
        }
      />
    ),
  };
});

function renderLogo() {
  render(
    <OnboardingChatMessageBubble
      colors={COLORS}
      data={createInitialConversation(null).data}
      message={{
        id: 'logo-preview',
        role: 'assistant',
        text: 'Preview your store logo',
        logoPreviewUri: 'https://example.invalid/preview.png',
      }}
    />
  );
}

it('renders the store logo using the built-in image component', () => {
  renderLogo();
  expect(
    screen.getByRole('img', { name: 'Generated store logo preview' })
  ).toBeInTheDocument();
});

it('shows a fallback when the logo preview fails to load', () => {
  renderLogo();
  fireEvent.error(
    screen.getByRole('img', { name: 'Generated store logo preview' })
  );
  expect(screen.getByText('Logo preview unavailable')).toBeInTheDocument();
});
