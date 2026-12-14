// @vitest-environment node

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/mycover', () => ({
  MYCOVER_PRODUCTS: {
    'gadget-prod': {
      name: 'Gadget Cover V2',
      providerName: 'Sovereign Trust Insurance Plc',
      category: 'gadget',
    },
    'laptop-prod': {
      name: 'Laptop Insurance (Basic)',
      providerName: 'Sovereign Trust Insurance Plc',
      category: 'laptop',
    },
  },
}));

import {
  buildLegacyPolicyInsertRow,
  buildPendingPolicyReconciliationPatch,
  formatLegacyDeviceLabel,
  type RawPolicyRecord,
  readCustomerFromPolicy,
} from './insurance-legacy-mapper';

const basePolicy: RawPolicyRecord = {
  id: 'mc-pol-1',
  policy_number: 'MC-100',
  purchase_id: 'purch-1',
  product_id: 'gadget-prod',
  provider_id: 'prov-1',
  customer_id: 'mc-cust-1',
  amount: '5000',
  is_active: true,
  certificate_url: 'https://mycover.ai/cert.pdf',
  start_date: '2026-01-01T00:00:00Z',
  expiration_date: '2027-01-01T00:00:00Z',
};

describe('insurance-legacy-mapper', () => {
  describe('readCustomerFromPolicy', () => {
    it('normalizes nested customer fields and falls back across mca_payload', () => {
      expect(
        readCustomerFromPolicy({
          ...basePolicy,
          customer: {
            email: '  ADA@Example.com ',
            first_name: 'Ada',
            last_name: 'Lovelace',
            phone_number: ' +2348011111111 ',
          },
        })
      ).toEqual({
        email: 'ada@example.com',
        name: 'Ada Lovelace',
        phone: '+2348011111111',
      });

      expect(
        readCustomerFromPolicy({
          ...basePolicy,
          customer_name: 'Grace Hopper',
          mca_payload: {
            email: 'grace@example.com',
            phone_number: '08022222222',
          },
        })
      ).toEqual({
        email: 'grace@example.com',
        name: 'Grace Hopper',
        phone: '08022222222',
      });
    });

    it('returns nulls when customer fields are blank or absent', () => {
      expect(readCustomerFromPolicy({ ...basePolicy, email: '   ' })).toEqual({
        email: null,
        name: null,
        phone: null,
      });
    });
  });

  describe('formatLegacyDeviceLabel', () => {
    it('prefers product_name, falls back to device make/model, and defaults gracefully', () => {
      expect(formatLegacyDeviceLabel({ product_name: ' iPhone 16 Pro ' })).toBe(
        'iPhone 16 Pro'
      );
      expect(
        formatLegacyDeviceLabel({
          device_make: 'Apple',
          device_model: 'MacBook',
        })
      ).toBe('Apple MacBook');
      expect(formatLegacyDeviceLabel(null)).toBe('Insured Device');
    });
  });

  describe('buildLegacyPolicyInsertRow', () => {
    it('maps gadget policy coverage from device value and matched customer metadata', () => {
      const row = buildLegacyPolicyInsertRow(
        {
          ...basePolicy,
          device_make: 'Apple',
          device_model: 'iPhone 16',
          serial_number: 'SN-1',
          imei: '123456789012345',
          device_value: 200_000,
        },
        'merch-1',
        { email: 'fallback@example.com', name: 'Fallback', phone: '0800' },
        {
          id: 'cust-1',
          email: 'ada@example.com',
          name: 'Ada Lovelace',
          phone: '0801',
        }
      );

      expect(row).toMatchObject({
        merchant_id: 'merch-1',
        customer_id: 'cust-1',
        status: 'active',
        policy_type: 'gadget',
        coverage_amount: 200_000,
        premium_amount: 5000,
        customer_email: 'ada@example.com',
        source: 'mycover_import',
      });
    });

    it('infers laptop policy_type and fallback coverage from premium when raw coverage is absent', () => {
      const row = buildLegacyPolicyInsertRow(
        {
          ...basePolicy,
          product_id: 'laptop-prod',
          policy_number: '',
          certificate_url: null,
          is_active: false,
          amount: '10000',
          meta: { policy_number: 'MC-META', certificate_url: 'https://c.pdf' },
        },
        'merch-1',
        { email: 'buyer@example.com', name: 'Buyer', phone: null },
        undefined
      );

      expect(row).toMatchObject({
        customer_id: null,
        status: 'expired',
        policy_type: 'laptop',
        coverage_amount: 200_000,
        mycover_policy_number: 'MC-META',
        certificate_url: 'https://c.pdf',
        inspection_status: null,
      });
    });

    it('preserves pending inspection state and hosted links from MyCover SDK fields', () => {
      const pendingRow = buildLegacyPolicyInsertRow(
        {
          ...basePolicy,
          is_approved: false,
          sdk: {
            inspection_link: 'https://mycover.ai/purchase?q=inspect-pending',
          },
        },
        'merch-1',
        { email: 'buyer@example.com', name: 'Buyer', phone: null },
        undefined
      );

      expect(pendingRow).toMatchObject({
        inspection_status: 'pending',
        inspection_link: 'https://mycover.ai/purchase?q=inspect-pending',
        claim_link: null,
      });

      const approvedRow = buildLegacyPolicyInsertRow(
        {
          ...basePolicy,
          is_approved: true,
          sdk: { claim_link: 'https://mycover.ai/purchase?q=claim-ok' },
        },
        'merch-1',
        { email: 'buyer@example.com', name: 'Buyer', phone: null },
        undefined
      );

      expect(approvedRow).toMatchObject({
        inspection_status: 'completed',
        inspection_link: null,
        claim_link: 'https://mycover.ai/purchase?q=claim-ok',
      });
    });
  });

  describe('buildPendingPolicyReconciliationPatch', () => {
    it('sets mycover_policy_id, certificate_url, and clears activation_failure_reason', () => {
      const patch = buildPendingPolicyReconciliationPatch({
        ...basePolicy,
        expiration_date: '2029-01-01T00:00:00Z',
      });

      expect(patch).toMatchObject({
        mycover_policy_id: 'mc-pol-1',
        mycover_policy_number: 'MC-100',
        mycover_purchase_id: 'purch-1',
        mycover_customer_id: 'mc-cust-1',
        certificate_url: 'https://mycover.ai/cert.pdf',
        status: 'active',
        activation_failure_reason: null,
      });
    });
  });
});
