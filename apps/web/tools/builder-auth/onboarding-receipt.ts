import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseBuilderOnboardingKey } from '../../src/lib/builder-connector/parse-builder-onboarding-key.ts';
import { BUILDER_PILOT_ISSUER } from '../../src/lib/builder-connector/resource.ts';
import { signBuilderOnboardingIntent } from '../../src/lib/builder-connector/sign-builder-onboarding-intent.ts';
import { verifyBuilderOnboardingReceipt } from '../../src/lib/builder-connector/verify-builder-onboarding-receipt.ts';
import type { CreateOnboardingStart } from './interactions.ts';
import type { AuthStorage } from './storage.ts';

const maxBodyLength = 8192;

type ReceiptBinding = { state: string; subject: string; clientId: string };

function transactionKey(
  purpose: 'accepted' | 'approved',
  input: ReceiptBinding
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'baci-builder-onboarding',
        purpose,
        input.state,
        input.clientId,
        input.subject,
      ])
    )
    .digest('hex');
}

async function readReceipt(req: IncomingMessage): Promise<string> {
  if (
    req.method !== 'POST' ||
    req.headers.origin !== undefined ||
    req.headers.cookie !== undefined ||
    req.headers['content-type']?.split(';')[0].trim().toLowerCase() !==
      'application/json'
  ) {
    throw new Error('Invalid onboarding receipt request');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBodyLength)
      throw new Error('Invalid onboarding receipt request');
    chunks.push(bytes);
  }
  const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (
    typeof body !== 'object' ||
    !body ||
    !('receipt' in body) ||
    typeof body.receipt !== 'string'
  ) {
    throw new Error('Invalid onboarding receipt request');
  }
  return body.receipt;
}

export function createBuilderOnboarding({
  storage,
  issuer,
  webOrigin,
  key,
  email,
  selfService = false,
  enrollmentId,
  notBefore,
}: {
  storage: Pick<AuthStorage, 'putOnboardingReceipt' | 'takeTransaction'>;
  issuer: string;
  webOrigin: string;
  key: string;
  email: string;
  selfService?: boolean;
  enrollmentId: string;
  notBefore: number;
}) {
  if (issuer !== BUILDER_PILOT_ISSUER || webOrigin !== 'https://usebaci.com') {
    throw new Error('Invalid builder onboarding origin');
  }
  parseBuilderOnboardingKey(key);
  const enrollment = { enrollmentId, notBefore };
  const matchesEnrollment = (
    proof: ReturnType<typeof verifyBuilderOnboardingReceipt>
  ) =>
    (selfService || proof.email === email) &&
    proof.enrollmentId === enrollmentId &&
    proof.notBefore === notBefore;
  const createOnboardingStart: CreateOnboardingStart = (input) => {
    const url = new URL('/auth/builder-oauth/start', webOrigin);
    url.searchParams.set(
      'intent',
      signBuilderOnboardingIntent({ ...input, ...enrollment }, key)
    );
    return url;
  };

  return {
    createOnboardingStart,
    async handleReceipt(req: IncomingMessage, res: ServerResponse) {
      try {
        const token = await readReceipt(req);
        const proof = verifyBuilderOnboardingReceipt(token, key);
        if (!matchesEnrollment(proof))
          throw new Error('Invalid onboarding enrollment');
        // The accepted marker outlives consumption of the approval transaction.
        // The transaction table's unique key rejects re-submission of the receipt.
        const accepted = transactionKey('accepted', proof);
        const approved = transactionKey('approved', proof);
        await storage.putOnboardingReceipt(accepted, approved, token);
        res.writeHead(204);
      } catch {
        res.writeHead(400);
      }
      res.end();
    },
    async takeApprovedReceipt(input: ReceiptBinding, expectedEmail?: string) {
      const approved = transactionKey('approved', input);
      const stored = await storage.takeTransaction(approved, approved);
      if (typeof stored !== 'string') return false;
      try {
        const proof = verifyBuilderOnboardingReceipt(stored, key);
        return (
          (!selfService || proof.email === expectedEmail) &&
          proof.state === input.state &&
          proof.subject === input.subject &&
          proof.clientId === input.clientId &&
          matchesEnrollment(proof)
        );
      } catch {
        return false;
      }
    },
  };
}
