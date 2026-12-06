import { vi } from 'vitest';

const mockNotifyMerchant = vi
  .fn()
  .mockResolvedValue({ sent: 1, failed: 0, errors: [] });
const mockNotifyCustomer = vi
  .fn()
  .mockResolvedValue({ sent: 1, failed: 0, errors: [] });
const mockSendEmail = vi.fn().mockResolvedValue({
  success: true,
  messageId: 'email-1',
});

vi.mock('@/lib/expo-push', () => ({
  formatCurrency: (amount: number, currency = 'NGN') =>
    new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
    }).format(amount),
  notifyMerchant: (...args: unknown[]) => mockNotifyMerchant(...args),
  notifyCustomer: (...args: unknown[]) => mockNotifyCustomer(...args),
}));

vi.mock('@/lib/zeptomail', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

export { mockNotifyCustomer, mockNotifyMerchant, mockSendEmail };
