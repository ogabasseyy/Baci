import { beforeEach, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import type { ChatModal } from '@/components/chat/ChatModal';
import { submitSantaLetter } from '@/lib/submit-santa-letter';
import { SantaSavingsLetter } from './SantaSavingsLetter';

jest.mock('@/lib/submit-santa-letter', () => ({
  submitSantaLetter: jest.fn(),
}));
jest.mock('@/components/chat/ChatModal', () => {
  const { Button, Text, TextInput } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    ChatModal: ({
      messages,
      input,
      onSend,
      onChangeInput,
    }: ComponentProps<typeof ChatModal>) => (
      <>
        {messages.map((message) => (
          <Text key={message.id}>{message.text}</Text>
        ))}
        <TextInput
          value={input}
          onChangeText={onChangeInput}
          accessibilityLabel="Draft"
        />
        <Button title="Send" onPress={() => onSend(input)} />
      </>
    ),
  };
});

function openComposer() {
  const refresh = jest.fn<() => Promise<boolean>>().mockResolvedValue(true);
  render(
    <SantaSavingsLetter
      identity={{ merchantSlug: 'ogabassey', userId: 'qa-shopper' }}
      onClose={jest.fn()}
      onRefresh={refresh}
      plan={{
        goalId: 'qa-goal',
        device: 'QA phone',
        devicePrice: 1000,
        saved: 800,
        target: 800,
        targetPercent: 80,
        canWrite: true,
        decision: null,
        verifiedAmount: null,
        requiresGoodDeed: true,
      }}
    />
  );
  return refresh;
}

function send(text: string) {
  fireEvent.changeText(screen.getByLabelText('Draft'), text);
  fireEvent.press(screen.getByRole('button', { name: 'Send' }));
}

beforeEach(() => {
  jest.mocked(submitSantaLetter).mockReset();
});

it.each([
  ['markup', '<b>I saved for this</b>'],
  ['Unicode markup', '<é>I saved for this</é>'],
  ['Unicode markup', '<雪>I saved for this</雪>'],
  ['length', '🎁'.repeat(1501)],
])('keeps a typed letter with invalid %s in the input before staging a good deed', (_, invalidLetter) => {
  const refresh = openComposer();
  send(invalidLetter);

  expect(
    screen.getByText(/keep your letter to 1,500 characters/)
  ).toBeOnTheScreen();
  expect(screen.getByLabelText('Draft')).toHaveProp('value', invalidLetter);
  expect(screen.queryByText(/Tell me one good thing/)).toBeNull();
  expect(submitSantaLetter).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it.each([
  ['markup', '<!-- comment -->'],
  ['length', '🌟'.repeat(1001)],
])('keeps an invalid good deed (%s) editable and sends corrected plain text at the Unicode limits', async (_, invalidDeed) => {
  const refresh = openComposer();
  const letter = `<3 ${'🎁'.repeat(1497)}`;
  send(` ${letter} `);
  expect(screen.getByText(/Tell me one good thing/)).toBeOnTheScreen();

  send(invalidDeed);
  expect(
    screen.getByText(/keep your good deed to 1,000 characters/)
  ).toBeOnTheScreen();
  expect(screen.getByLabelText('Draft')).toHaveProp('value', invalidDeed);
  expect(submitSantaLetter).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();

  const goodDeed = `a < b ${'🌟'.repeat(994)}`;
  jest.mocked(submitSantaLetter).mockResolvedValueOnce({
    decision: 'review',
    verifiedAmount: 800,
  });
  send(` ${goodDeed} `);
  expect(await screen.findByText(/team for review/)).toBeOnTheScreen();
  expect(submitSantaLetter).toHaveBeenCalledWith(expect.any(Object), {
    letter,
    goodDeed,
  });
});
