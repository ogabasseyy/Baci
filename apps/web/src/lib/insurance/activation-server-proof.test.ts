import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createInsuranceActivationPreflightProof,
  createInsuranceActivationServerProof,
  createMerchantClaimFailureServerProof,
  INSURANCE_ACTIVATION_PREFLIGHT_POLICY_ID,
  INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
} from './activation-server-proof';

const testSecret = randomBytes(32).toString('hex');

describe('createInsuranceActivationServerProof', () => {
  it('signs canonical Option B finalization payloads with SHA-256 HMAC', () => {
    const proof = createInsuranceActivationServerProof({
      policyId: 'pol-1',
      status: 'active',
      referenceId: 'baci-act-1-1',
      mycoverRequestId: 'req-1',
      mycoverPolicyId: 'mc-pol-1',
      mycoverPolicyNumber: 'MC-100',
      mycoverPurchaseId: 'pur-1',
      mycoverCustomerId: 'cust-1',
      premiumAmount: 5000,
      policyStartDate: '2026-12-01T10:15:30.456Z',
      policyExpiryDate: '2027-12-01T10:15:30.000Z',
      certificateUrl: 'https://mycover.ai/cert.pdf',
      mycoverProviderReferenceId: 'mc-prov-ref-1',
      issuedAt: '2026-12-07T12:00:00.000Z',
      secret: testSecret,
    });

    const expectedCanonical = [
      INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
      'pol-1',
      'active',
      'baci-act-1-1',
      'req-1',
      'mc-pol-1',
      'MC-100',
      'pur-1',
      'cust-1',
      '5000.00',
      '2026-12-01T10:15:30Z',
      '2027-12-01T10:15:30Z',
      'https://mycover.ai/cert.pdf',
      '',
      'mc-prov-ref-1',
      '2026-12-07T12:00:00.000Z',
    ].join('\n');

    expect(proof).toEqual({
      version: INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
      issued_at: '2026-12-07T12:00:00.000Z',
      signature: createHmac('sha256', testSecret)
        .update(expectedCanonical)
        .digest('hex'),
    });
  });

  it('produces identical empty canonical segments when optional fields or 0 premium are omitted', () => {
    const proof = createInsuranceActivationServerProof({
      policyId: 'pol-2',
      status: 'failed',
      referenceId: 'baci-act-2-1-r1',
      premiumAmount: 0,
      failureReason: 'Validation failed',
      issuedAt: '2026-12-07T12:00:00.000Z',
      secret: testSecret,
    });

    const expectedCanonical = [
      INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
      'pol-2',
      'failed',
      'baci-act-2-1-r1',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      'Validation failed',
      '',
      '2026-12-07T12:00:00.000Z',
    ].join('\n');

    expect(proof.signature).toBe(
      createHmac('sha256', testSecret).update(expectedCanonical).digest('hex')
    );
  });

  it('signs domain-separated preflight proofs using the fixed zero policy ID', () => {
    const proof = createInsuranceActivationPreflightProof('baci-act-3-1', {
      issuedAt: '2026-12-07T12:00:00.000Z',
      secret: testSecret,
    });

    const expectedCanonical = [
      INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
      INSURANCE_ACTIVATION_PREFLIGHT_POLICY_ID,
      'preflight',
      'baci-act-3-1',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '2026-12-07T12:00:00.000Z',
    ].join('\n');

    expect(proof.signature).toBe(
      createHmac('sha256', testSecret).update(expectedCanonical).digest('hex')
    );
  });

  it('signs domain-separated merchant failure proofs distinct from customer failed proofs', () => {
    const merchantProof = createMerchantClaimFailureServerProof({
      orderId: 'order-1',
      referenceId: 'baci-merch-order-1-item-1',
      failureReason: 'Provider rejected image',
      issuedAt: '2026-12-07T12:00:00.000Z',
      secret: testSecret,
    });
    const customerFailedProof = createInsuranceActivationServerProof({
      policyId: 'order-1',
      status: 'failed',
      referenceId: 'baci-merch-order-1-item-1',
      failureReason: 'Provider rejected image',
      issuedAt: '2026-12-07T12:00:00.000Z',
      secret: testSecret,
    });

    const expectedCanonical = [
      INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
      'order-1',
      'merchant_failed',
      'baci-merch-order-1-item-1',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      'Provider rejected image',
      '',
      '2026-12-07T12:00:00.000Z',
    ].join('\n');

    expect(merchantProof.signature).toBe(
      createHmac('sha256', testSecret).update(expectedCanonical).digest('hex')
    );
    expect(merchantProof.signature).not.toBe(customerFailedProof.signature);
  });
});
