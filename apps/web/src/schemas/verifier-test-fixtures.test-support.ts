export const verifierFixtures = {
  id: 'a1e5c9ba-b892-481d-8d62-c9ede40439ad',
  digest: 'a'.repeat(64),
  get receipt() {
    return {
      merchantId: this.id,
      jobId: this.id,
      attemptNonce: this.id,
      buildDigest: this.digest,
      receiptDigest: this.digest,
      hostOrigin: 'https://synthetic.mybaci.store',
      workerBuildDigest: this.digest,
    };
  },
  get envelope() {
    return {
      version: 1,
      nonce: this.digest,
      expiresAt: 1200,
      accessToken: 'synthetic.linked.token',
      actorUserId: this.id,
      connectionId: this.id,
      grantVersion: 1,
    };
  },
  get selection() {
    return { buildId: this.id, routeId: '/', idempotencyKey: this.id };
  },
};
