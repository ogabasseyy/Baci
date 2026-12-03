import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { COLORS } from '@/constants/theme';
import { OnboardingChatMessageBubble } from './OnboardingChatMessageBubble';
import { createInitialConversation } from './onboarding-chat.types';

// Match admin binaries that do not register ExpoImage. Reintroducing the import fails this test.
vi.mock('expo-image', () => {
  throw new Error("Cannot find native module 'ExpoImage'");
});

it('renders the store logo using the built-in image component', () => {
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
  expect(
    screen.getByLabelText('Generated store logo preview')
  ).toBeInTheDocument();
});
