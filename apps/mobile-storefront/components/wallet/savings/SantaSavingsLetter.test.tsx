import { beforeEach, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
      composerAccessory,
      composerDisabled,
      onSend,
      onChangeInput,
    }: ComponentProps<typeof ChatModal>) => (
      <>
        {messages.map((message) => (
          <Text key={message.id}>{message.text}</Text>
        ))}
        {composerAccessory}
        {!composerDisabled && (
          <TextInput
            value={input}
            onChangeText={onChangeInput}
            accessibilityLabel="Letter draft"
          />
        )}
        {!composerDisabled && (
          <Button title="Send" onPress={() => onSend(input)} />
        )}
      </>
    ),
  };
});

const draft =
  'Dear Santa, I’ve saved toward the QA phone. Would you consider my wish?';

function renderLetter(
  requiresGoodDeed: boolean,
  device = 'QA phone',
  refresh = jest.fn<() => Promise<boolean>>().mockResolvedValue(true)
) {
  render(
    <SantaSavingsLetter
      identity={{ merchantSlug: 'ogabassey', userId: 'qa-shopper' }}
      onClose={jest.fn()}
      onRefresh={refresh}
      plan={{
        goalId: 'qa-goal',
        device,
        devicePrice: 1000,
        saved: 950,
        target: 800,
        targetPercent: 80,
        canWrite: true,
        decision: null,
        verifiedAmount: null,
        requiresGoodDeed,
      }}
    />
  );
  return refresh;
}

beforeEach(() => {
  jest.mocked(submitSantaLetter).mockReset();
});

it('uses a complete generic draft when the device name would exceed the letter limit', () => {
  const longDevice = `QA phone ${'X'.repeat(1450)}`;
  renderLetter(false, longDevice);

  const input = screen.getByLabelText('Letter draft');
  expect(input.props.value.length).toBeLessThanOrEqual(1500);
  expect(input).toHaveProp(
    'value',
    'Dear Santa, I’ve saved toward my chosen device. Would you consider my wish?'
  );
});

it('retries the same draft after a network error and disables the composer after approval', async () => {
  jest
    .mocked(submitSantaLetter)
    .mockRejectedValueOnce(new Error('disconnected'))
    .mockResolvedValueOnce({ decision: 'approved', verifiedAmount: 950 });
  const refresh = renderLetter(false);
  fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText(/couldn’t send your letter/)).toBeTruthy();
  expect(screen.getByLabelText('Letter draft').props.value).toBe(draft);

  fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText(/letter was approved/)).toBeTruthy();
  expect(submitSantaLetter).toHaveBeenLastCalledWith(expect.any(Object), {
    letter: draft,
  });
  expect(screen.queryByLabelText('Letter draft')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('submits a good deed with a reviewed letter and disables the composer', async () => {
  jest
    .mocked(submitSantaLetter)
    .mockResolvedValueOnce({ decision: 'review', verifiedAmount: 800 });
  renderLetter(true);
  fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText(/Tell me one good thing/)).toBeTruthy();
  expect(submitSantaLetter).not.toHaveBeenCalled();

  fireEvent.changeText(
    screen.getByLabelText('Letter draft'),
    'I helped my neighbour.'
  );
  fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText(/team for review/)).toBeTruthy();
  expect(submitSantaLetter).toHaveBeenCalledWith(expect.any(Object), {
    letter: draft,
    goodDeed: 'I helped my neighbour.',
  });
  expect(screen.queryByLabelText('Letter draft')).toBeNull();
});

it('explains that a previously decided letter remains on file', async () => {
  jest.mocked(submitSantaLetter).mockResolvedValueOnce({
    decision: 'approved',
    verifiedAmount: 950,
    alreadySubmitted: true,
  });
  renderLetter(false);
  fireEvent.press(screen.getByText('Send'));

  expect(await screen.findByText(/already sent this letter/)).toBeTruthy();
  expect(screen.queryByLabelText('Letter draft')).toBeNull();
});

it('shows the original decision remains available when a changed draft is rejected', async () => {
  jest.mocked(submitSantaLetter).mockRejectedValueOnce(
    Object.assign(new Error('Letter changed'), {
      code: 'SANTA_LETTER_ALREADY_SUBMITTED',
    })
  );
  const refresh = renderLetter(false);
  fireEvent.press(screen.getByText('Send'));

  expect(await screen.findByText(/already submitted a letter/)).toBeTruthy();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('Letter draft')).toBeNull();
});

it('keeps a letter editable when current savings requires a good deed', async () => {
  jest.mocked(submitSantaLetter).mockRejectedValueOnce(
    Object.assign(new Error('stale'), {
      code: 'SANTA_GOOD_DEED_REQUIRED',
    })
  );
  renderLetter(false);
  fireEvent.press(screen.getByText('Send'));

  expect(await screen.findByText(/Tell me one good thing/)).toBeTruthy();
  fireEvent.press(screen.getByText('Edit letter'));
  expect(screen.getByLabelText('Letter draft').props.value).toBe(draft);
});

it('keeps a staged letter and waits for a corrected good deed after rejection', async () => {
  const providerMessage = '<b>Provider rejected the previous good deed</b>';
  const firstDeed = 'I volunteered.';
  const correctedDeed = 'I delivered groceries to my neighbour.';
  jest
    .mocked(submitSantaLetter)
    .mockRejectedValueOnce(
      Object.assign(new Error(providerMessage), {
        code: 'SANTA_GOOD_DEED_REQUIRED',
      })
    )
    .mockResolvedValueOnce({ decision: 'review', verifiedAmount: 800 });
  renderLetter(true);
  fireEvent.press(screen.getByText('Send'));
  fireEvent.changeText(screen.getByLabelText('Letter draft'), firstDeed);
  fireEvent.press(screen.getByText('Send'));

  const guidance = await screen.findByText(
    /Revise your good deed|couldn’t send your letter/
  );
  expect(guidance).toHaveTextContent(/Revise your good deed/);
  expect(screen.queryByText(providerMessage)).toBeNull();
  expect(screen.getByLabelText('Letter draft')).toHaveProp('value', firstDeed);
  expect(screen.getAllByText(draft)).toHaveLength(1);
  expect(submitSantaLetter).toHaveBeenCalledTimes(1);
  expect(submitSantaLetter).toHaveBeenNthCalledWith(1, expect.any(Object), {
    letter: draft,
    goodDeed: firstDeed,
  });

  fireEvent.changeText(screen.getByLabelText('Letter draft'), correctedDeed);
  expect(submitSantaLetter).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByText('Send'));

  expect(await screen.findByText(/team for review/)).toBeOnTheScreen();
  expect(submitSantaLetter).toHaveBeenCalledTimes(2);
  expect(submitSantaLetter).toHaveBeenNthCalledWith(2, expect.any(Object), {
    letter: draft,
    goodDeed: correctedDeed,
  });
});

it('keeps the good deed correction visible while editing the original letter', async () => {
  jest.mocked(submitSantaLetter).mockRejectedValueOnce(
    Object.assign(new Error('rejected good deed'), {
      code: 'SANTA_GOOD_DEED_REQUIRED',
    })
  );
  renderLetter(true);
  fireEvent.press(screen.getByText('Send'));
  fireEvent.changeText(screen.getByLabelText('Letter draft'), 'I volunteered.');
  fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText(/Revise your good deed/)).toBeOnTheScreen();

  fireEvent.press(screen.getByText('Edit letter'));

  expect(screen.getByLabelText('Letter draft')).toHaveProp('value', draft);
  expect(
    screen.getByText(/couldn’t accept your last good deed/)
  ).toBeOnTheScreen();
  expect(screen.queryByText(/Revise your good deed/)).toBeNull();

  fireEvent.press(screen.getByText('Send'));
  expect(screen.getByText(/Tell me one good thing/)).toBeOnTheScreen();
  expect(submitSantaLetter).toHaveBeenCalledTimes(1);
});

it('keeps the rejected draft editable and explains how to correct it', async () => {
  jest.mocked(submitSantaLetter).mockRejectedValueOnce(
    Object.assign(new Error('invalid text'), {
      code: 'SANTA_INVALID_LETTER',
    })
  );
  renderLetter(false);
  fireEvent.press(screen.getByText('Send'));

  expect(await screen.findByText(/Use plain text/)).toBeTruthy();
  expect(screen.getByLabelText('Letter draft').props.value).toBe(draft);
});

it('keeps the draft but blocks another submission until savings status is refreshed', async () => {
  const pendingRefresh = Promise.withResolvers<boolean>();
  const refresh = jest
    .fn<() => Promise<boolean>>()
    .mockReturnValueOnce(pendingRefresh.promise)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  jest.mocked(submitSantaLetter).mockRejectedValueOnce(
    Object.assign(new Error('stale'), {
      code: 'SANTA_TARGET_NOT_REACHED',
    })
  );
  renderLetter(true, 'QA phone', refresh);
  fireEvent.press(screen.getByText('Send'));
  fireEvent.changeText(
    screen.getByLabelText('Letter draft'),
    'I helped my neighbour.'
  );
  fireEvent.press(screen.getByText('Send'));

  expect(await screen.findByText(/Reach your challenge target/)).toBeTruthy();
  expect(screen.getByLabelText('Letter draft').props.value).toBe(draft);
  expect(refresh).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByText('Send'));
  expect(screen.queryByText(/Tell me one good thing/)).toBeNull();
  expect(submitSantaLetter).toHaveBeenCalledTimes(1);

  await act(async () =>
    pendingRefresh.reject(new Error('Private network error'))
  );
  expect(
    screen.getByText(/couldn’t refresh your savings status/)
  ).toBeOnTheScreen();
  expect(screen.queryByText('Private network error')).toBeNull();
  expect(screen.queryByText('Send')).toBeNull();

  fireEvent.press(screen.getByText('Check savings status'));
  expect(await screen.findByText('Check savings status')).toBeOnTheScreen();
  expect(screen.queryByText('Send')).toBeNull();
  fireEvent.press(screen.getByText('Check savings status'));
  expect(await screen.findByLabelText('Letter draft')).toHaveProp(
    'value',
    draft
  );
  expect(refresh).toHaveBeenCalledTimes(3);
  expect(submitSantaLetter).toHaveBeenCalledTimes(1);
});
