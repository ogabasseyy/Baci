import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-data';

const mockFetchWithCsrf = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));

import { AssuranceActivationDialog } from './assurance-activation-dialog';

const phoneItem: ActivatableAssuranceItemDto = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'OG-1001',
  orderItemId: '22222222-2222-4222-8222-222222222222',
  productId: '33333333-3333-4333-8333-333333333333',
  name: 'iPhone 16 Pro Max',
  price: 1_800_000,
  assuranceFee: 90_000,
  deviceType: 'Phone',
  deviceMake: 'Apple',
  deviceModel: 'iPhone 16 Pro Max',
  deviceColor: 'Black Titanium',
  imei: '356938035643809',
  serialNumber: null,
  imageUrl: 'https://cdn.ogabassey.com/iphone16.jpg',
  deliveredAt: '2026-12-01T10:00:00Z',
  mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
};

const laptopItem: ActivatableAssuranceItemDto = {
  ...phoneItem,
  orderItemId: '44444444-4444-4444-8444-444444444444',
  name: 'MacBook Air M3',
  deviceType: 'Laptop',
  imei: null,
  serialNumber: null,
};

describe('AssuranceActivationDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders pre-filled IMEI and requires date of birth before submitting', async () => {
    render(
      <AssuranceActivationDialog
        item={phoneItem}
        open
        onOpenChange={vi.fn()}
        onActivated={vi.fn()}
      />
    );

    expect(screen.getByDisplayValue('356938035643809')).toBeInTheDocument();
    const form = screen
      .getByRole('button', { name: 'Activate Protection' })
      .closest('form');
    expect(form).not.toBeNull();
    if (form) {
      fireEvent.submit(form);
    }

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Please enter your date of birth.'
    );
    expect(mockFetchWithCsrf).not.toHaveBeenCalled();
  });

  it('validates minimum 10-character serial number for laptops', async () => {
    render(
      <AssuranceActivationDialog
        item={laptopItem}
        open
        onOpenChange={vi.fn()}
        onActivated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Date of Birth'), {
      target: { value: '1995-05-10' },
    });
    fireEvent.change(screen.getByLabelText(/Serial Number/), {
      target: { value: 'SHORT123' },
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Activate Protection' })
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Laptop protection requires a serial number with at least 10 characters.'
    );
    expect(mockFetchWithCsrf).not.toHaveBeenCalled();
  });

  it('submits multipart FormData with device photo, opens inspection URL, and notifies caller', async () => {
    const onOpenChange = vi.fn();
    const onActivated = vi.fn();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    mockFetchWithCsrf.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'active',
          inspectionLink: 'https://inspect.mycover.ai/123',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(
      <AssuranceActivationDialog
        item={phoneItem}
        open
        onOpenChange={onOpenChange}
        onActivated={onActivated}
      />
    );

    fireEvent.change(screen.getByLabelText('Date of Birth'), {
      target: { value: '1995-05-10' },
    });

    const photo = new File(['jpeg-bytes'], 'device.jpg', {
      type: 'image/jpeg',
    });
    const fileInput = screen.getByLabelText(/Device Photo/i);
    fireEvent.change(fileInput, { target: { files: [photo] } });

    fireEvent.click(
      screen.getByRole('button', { name: 'Activate Protection' })
    );

    await waitFor(() => {
      expect(mockFetchWithCsrf).toHaveBeenCalledTimes(1);
    });

    const [url, init] = mockFetchWithCsrf.mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('/api/insurance/activate');
    expect(init.method).toBe('POST');
    const submitted = init.body as FormData;
    expect(submitted.get('orderId')).toBe(phoneItem.orderId);
    expect(submitted.get('imei')).toBe('356938035643809');
    expect(submitted.get('devicePhoto')).toBeInstanceOf(File);

    expect(openSpy).toHaveBeenCalledWith(
      'https://inspect.mycover.ai/123',
      '_blank',
      'noopener,noreferrer'
    );
    expect(onActivated).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    openSpy.mockRestore();
  });

  it('surfaces server validation errors returned by /api/insurance/activate', async () => {
    mockFetchWithCsrf.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: 'IMEI already covered on another policy.' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(
      <AssuranceActivationDialog
        item={phoneItem}
        open
        onOpenChange={vi.fn()}
        onActivated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Date of Birth'), {
      target: { value: '1995-05-10' },
    });
    const photo = new File(['jpeg-bytes'], 'device.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(screen.getByLabelText(/Device Photo/i), {
      target: { files: [photo] },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Activate Protection' })
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'IMEI already covered on another policy.'
    );
  });

  it('requires a device photo upload before calling /api/insurance/activate', async () => {
    render(
      <AssuranceActivationDialog
        item={phoneItem}
        open
        onOpenChange={vi.fn()}
        onActivated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Date of Birth'), {
      target: { value: '1995-05-10' },
    });
    const form = screen
      .getByRole('button', { name: 'Activate Protection' })
      .closest('form');
    if (form) {
      fireEvent.submit(form);
    }

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Please upload a clear photo of your device to activate protection.'
    );
    expect(mockFetchWithCsrf).not.toHaveBeenCalled();
  });
});
