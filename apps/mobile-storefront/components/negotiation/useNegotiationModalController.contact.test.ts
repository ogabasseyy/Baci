import { describe, expect, it, jest } from '@jest/globals';
import { AuthSessionMissingError } from '@supabase/supabase-js';
import { act } from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  mockGetUser,
  mockInsert,
  mockLaunchImageLibraryAsync,
  mockUploadNegotiationEvidence,
  renderController,
} from './negotiation-controller.test-utils';

describe('useNegotiationModalController.contact', () => {
  it('persists a normalized customer_phone when one is entered', async () => {
    const { result } = renderController();

    act(() => {
      result.current.setOffer('₦90,000');
      result.current.setUploadLink('https://proof.example/listing');
      result.current.setPhone('0803 123 4567');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ customer_phone: '2348031234567' })
    );
  });

  it('allows a guest submission when Supabase reports a missing session', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: new AuthSessionMissingError(),
    });
    const { result } = renderController();

    act(() => {
      result.current.setOffer('₦90,000');
      result.current.setUploadLink('https://proof.example/listing');
      result.current.setPhone('0803 123 4567');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: null,
        customer_phone: '2348031234567',
      })
    );
  });

  it('blocks evidence upload when the authentication check fails unexpectedly', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: new Error('auth unavailable'),
    });
    mockLaunchImageLibraryAsync.mockResolvedValueOnce({
      assets: [{ uri: 'file://proof.png' }],
      canceled: false,
    });
    const { result } = renderController();

    act(() => {
      result.current.setPhone('0803 123 4567');
    });
    await act(async () => {
      await result.current.pickImage();
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockUploadNegotiationEvidence).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(result.current.status).toBe('upload');
    expect(alertSpy).toHaveBeenCalledWith(
      'Upload failed',
      'Unable to upload evidence image. Please try again or use a link.'
    );
  });

  it('requires a phone number for guest review requests', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const { result } = renderController();

    act(() => {
      result.current.setOffer('₦90,000');
      result.current.setUploadLink('https://proof.example/listing');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockInsert).not.toHaveBeenCalled();
    expect(result.current.status).toBe('upload');
    expect(alertSpy).toHaveBeenCalledWith(
      'Error',
      'Enter a Phone / WhatsApp number so the merchant can reach you about this offer.'
    );
  });

  it('requires direct contact when the signed-in account has no email or phone', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockGetUser.mockResolvedValueOnce({
      data: {
        user: {
          email: undefined,
          id: 'customer-without-contact',
          phone: undefined,
        },
      },
      error: null,
    });
    const { result } = renderController();

    act(() => {
      result.current.setOffer('₦90,000');
      result.current.setUploadLink('https://proof.example/listing');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockInsert).not.toHaveBeenCalled();
    expect(result.current.status).toBe('upload');
    expect(alertSpy).toHaveBeenCalledWith(
      'Error',
      'Enter a Phone / WhatsApp number so the merchant can reach you about this offer.'
    );
  });

  it('validates guest contact before uploading selected evidence', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockLaunchImageLibraryAsync.mockResolvedValueOnce({
      assets: [{ uri: 'file://proof.png' }],
      canceled: false,
    });
    const { result } = renderController();

    await act(async () => {
      await result.current.pickImage();
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockUploadNegotiationEvidence).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Error',
      'Enter a Phone / WhatsApp number so the merchant can reach you about this offer.'
    );
  });

  it('rejects invalid phone input before inserting a merchant review request', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const { result } = renderController();

    act(() => {
      result.current.setOffer('₦90,000');
      result.current.setUploadLink('https://proof.example/listing');
      result.current.setPhone('not a phone');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockInsert).not.toHaveBeenCalled();
    expect(result.current.status).toBe('upload');
    expect(alertSpy).toHaveBeenCalledWith(
      'Error',
      'Enter a valid Phone / WhatsApp number.'
    );
  });

  it('prefills the phone field from a signed-in customer', () => {
    const { result } = renderController({ prefillPhone: '08029998888' });

    expect(result.current.phone).toBe('08029998888');
  });
});
