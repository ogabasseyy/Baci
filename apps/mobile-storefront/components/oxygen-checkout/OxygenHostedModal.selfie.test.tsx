import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { AppState, Linking, Modal } from 'react-native';
import { OxygenHostedModal } from './OxygenHostedModal';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);
const url = 'https://selfie.example/verify';
const props = {
  url,
  kind: 'selfie' as const,
  capabilities: {
    selfieOrigins: ['https://selfie.example'],
    hostedOrigins: [],
  },
  active: true,
  onRefresh: async () => undefined,
  onExit: jest.fn(),
};

function showModal() {
  act(() => screen.UNSAFE_getByType(Modal).props.onShow?.());
}

beforeEach(() => {
  AppState.currentState = 'active';
  openBrowser.mockReset();
  openBrowser.mockResolvedValue({
    type: 'opened',
  } as WebBrowser.WebBrowserResult);
});

it('opens automatically once after presentation and reopens the saved link on a new visit', async () => {
  const visit = render(<OxygenHostedModal {...props} />);
  expect(openBrowser).not.toHaveBeenCalled();
  showModal();
  expect(openBrowser).toHaveBeenCalledWith(url);
  await act(async () => {});
  showModal();
  expect(openBrowser).toHaveBeenCalledTimes(1);
  visit.unmount();

  render(<OxygenHostedModal {...props} />);
  showModal();
  expect(openBrowser).toHaveBeenCalledTimes(2);
  expect(openBrowser).toHaveBeenLastCalledWith(url);
  await act(async () => {});
});

it('starts verification directly when the customer taps the fallback after an automatic failure', async () => {
  openBrowser.mockRejectedValueOnce(new Error('Browser unavailable'));
  const external = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  render(<OxygenHostedModal {...props} />);
  showModal();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /Your progress is saved\./
  );
  await act(async () =>
    fireEvent.press(screen.getByRole('button', { name: 'Start selfie' }))
  );
  expect(openBrowser).toHaveBeenCalledTimes(1);
  expect(external).toHaveBeenCalledWith(url);
  external.mockRestore();
});

it('opens the same session in the system browser if the in-app camera did not start', async () => {
  const external = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    render(<OxygenHostedModal {...props} />);
    showModal();
    await act(async () => {});
    await act(async () =>
      fireEvent.press(screen.getByRole('button', { name: 'Start selfie' }))
    );
    expect(openBrowser).toHaveBeenCalledTimes(1);
    expect(external).toHaveBeenCalledWith(url);
  } finally {
    external.mockRestore();
  }
});

it('opens only the replacement when resuming an expired link', async () => {
  const onRenew = jest.fn();
  const visit = render(
    <OxygenHostedModal {...props} sessionExpired onRenew={onRenew} />
  );
  showModal();
  expect(openBrowser).not.toHaveBeenCalled();
  expect(screen.getByText('Your verification session expired')).toBeTruthy();
  const fresh = 'https://selfie.example/fresh';
  await act(async () =>
    visit.rerender(<OxygenHostedModal {...props} url={fresh} />)
  );
  expect(openBrowser).toHaveBeenCalledTimes(1);
  expect(openBrowser).toHaveBeenCalledWith(fresh);
});
