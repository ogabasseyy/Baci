import { describe, expect, it, jest } from '@jest/globals';
import { act } from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  mockCreateNegotiationSessionId,
  mockGetUser,
  mockInsert,
  mockLaunchImageLibraryAsync,
  mockUploadNegotiationEvidence,
  renderController,
} from './negotiation-controller.test-utils';

describe('useNegotiationModalController.retry', () => {
  it('uploads and submits only once for rapid taps, allowing retry after failure', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockGetUser.mockResolvedValue({
      data: { user: { email: 'buyer@example.com', id: 'customer-1' } },
    });
    mockLaunchImageLibraryAsync.mockResolvedValue({
      assets: [{ uri: 'file:///proof.png' }],
      canceled: false,
    });
    mockUploadNegotiationEvidence.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderController();
    act(() => {
      result.current.openUpload();
      result.current.setOffer('82000');
    });
    await act(async () => {
      await result.current.pickImage();
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });
    expect(result.current.status).toBe('upload');
    expect(mockInsert).not.toHaveBeenCalled();

    await act(async () => {
      const submit = result.current.handleUploadSubmit;
      await Promise.all(Array.from({ length: 10 }, () => submit()));
    });
    expect(mockUploadNegotiationEvidence).toHaveBeenCalledTimes(2);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('submitted');
  });

  it('retries an uncertain insert with the same ID and photo until the offer changes', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockGetUser.mockResolvedValue({
      data: { user: { email: 'buyer@example.com', id: 'customer-1' } },
    });
    mockLaunchImageLibraryAsync.mockResolvedValue({
      assets: [{ uri: 'file:///proof.png' }],
      canceled: false,
    });
    mockInsert
      .mockRejectedValueOnce(new Error('lost response'))
      .mockRejectedValueOnce(new Error('offline'));
    const { result } = renderController();
    act(() => {
      result.current.openUpload();
      result.current.setOffer('82000');
    });
    await act(async () => {
      await result.current.pickImage();
    });
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        await result.current.handleUploadSubmit();
      });
    }
    expect(mockInsert).toHaveBeenCalledTimes(2);
    const first = mockInsert.mock.calls[0][0];
    expect(first.id).toEqual(expect.any(String));
    expect(mockInsert.mock.calls[1][0]).toEqual(first);
    expect(mockUploadNegotiationEvidence).toHaveBeenCalledTimes(1);
    expect(mockCreateNegotiationSessionId).toHaveBeenCalledTimes(1);
    act(() => result.current.setOffer('83000'));
    await act(async () => {
      await result.current.handleUploadSubmit();
    });
    expect(mockInsert.mock.calls[2][0].id).not.toBe(first.id);
    expect(result.current.status).toBe('submitted');
  });

  it('returns to upload state and alerts when the insert fails', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockInsert.mockResolvedValue({ error: new Error('permission denied') });
    const { result } = renderController();

    act(() => {
      result.current.setOffer('₦90,000');
      result.current.setUploadLink('https://proof.example/listing');
      result.current.setPhone('0803 123 4567');
    });
    await act(async () => {
      await result.current.handleUploadSubmit();
    });

    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('upload');
    expect(alertSpy).toHaveBeenCalledWith(
      'Error',
      'Failed to submit request. Please try again.'
    );
    expect(result.current.message).not.toContain('Request submitted');
  });

  it('keeps a reopened review pending through the original submission', async () => {
    const { result, rerender } = renderController();
    mockGetUser.mockResolvedValue({
      data: { user: { email: 'buyer@example.com', id: 'customer-1' } },
    });
    const response = Promise.withResolvers<{ error: null }>();
    mockInsert.mockReturnValueOnce(response.promise);
    act(() => {
      result.current.openUpload();
      result.current.setUploadLink('https://proof.example/offer');
    });
    let submission: Promise<void> | undefined;
    await act(async () => {
      submission = result.current.handleUploadSubmit();
    });
    expect(mockInsert).toHaveBeenCalledTimes(1);
    rerender(false);
    rerender(true);
    expect(result.current.status).toBe('processing');
    expect(result.current.uploadLink).toBe('https://proof.example/offer');
    await act(async () => {
      response.resolve({ error: null });
      await submission;
    });
    expect(result.current.status).toBe('submitted');
    rerender(false);
    rerender(true);
    expect(result.current.status).toBe('input');
    expect(result.current.uploadLink).toBe('');
  });
});
