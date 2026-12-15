import type { Metadata } from 'next';
import AppBody from '@/components/app-body';
import { PlatformFooter } from '@/components/platform/footer';
import { PlatformHeader } from '@/components/platform/header';
import { PLATFORM_CONFIG } from '@/config/platform';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'Baci Privacy Policy',
  alternates: {
    canonical: new URL('/privacy', PLATFORM_CONFIG.url).toString(),
  },
};

export default function PrivacyPage() {
  return (
    <AppBody showNewsletterWidget={false}>
      <div className="flex flex-col min-h-screen">
        <PlatformHeader />
        <main className="flex-1 pt-32 pb-24">
          <div className="container max-w-3xl prose-baci">
            <h1>Privacy Policy</h1>
            <p className="text-lg text-muted-foreground">
              Last updated: December 15, 2026
            </p>

            <p>
              At Baci, we take your privacy seriously. This Privacy Policy
              explains how we collect, use, disclose, and safeguard your
              information when you visit our website or use our services.
            </p>

            <h2>Information We Collect</h2>
            <p>
              We collect information that you provide directly to us when you
              register for an account, create a store, make a purchase, or
              communicate with us. This may include your name, email address,
              business information, and payment details.
            </p>

            <h2>How We Use Your Information</h2>
            <ul>
              <li>To provide and maintain our Service</li>
              <li>To notify you about changes to our Service</li>
              <li>To allow you to participate in interactive features</li>
              <li>To provide customer support</li>
              <li>
                To gather analysis or valuable information so that we can
                improve our Service
              </li>
            </ul>

            <h2>Data Security</h2>
            <p>
              The security of your data is important to us, but remember that no
              method of transmission over the Internet, or method of electronic
              storage is 100% secure. While we strive to use commercially
              acceptable means to protect your Personal Data, we cannot
              guarantee its absolute security.
            </p>

            <h2>Subscriptions and Payments</h2>
            <p>
              Baci offers auto-renewable subscription plans through Apple&apos;s
              App Store. When you subscribe:
            </p>
            <ul>
              <li>
                Payment will be charged to your Apple ID account at confirmation
                of purchase
              </li>
              <li>
                Subscription automatically renews unless cancelled at least 24
                hours before the end of the current period
              </li>
              <li>
                Your account will be charged for renewal within 24 hours prior
                to the end of the current period
              </li>
              <li>
                You can manage and cancel your subscriptions by going to your
                Apple ID account settings after purchase
              </li>
              <li>
                Any unused portion of a free trial period will be forfeited when
                you purchase a subscription
              </li>
            </ul>
            <p>
              Subscription data and purchase history are processed by Apple and
              RevenueCat. We receive confirmation of your subscription status
              but do not have access to your payment card details.
            </p>

            <h2>Third-Party Services</h2>
            <p>
              We use the following third-party services that may collect
              information:
            </p>
            <ul>
              <li>
                <strong>Apple App Store</strong> - For app distribution and
                in-app purchases
              </li>
              <li>
                <strong>RevenueCat</strong> - For subscription management and
                analytics
              </li>
              <li>
                <strong>Supabase</strong> - For authentication and data storage
              </li>
              <li>
                <strong>Payment Processors</strong> - Paystack, Korapay for
                transaction processing
              </li>
            </ul>

            <h2>Merchant analytics connectors</h2>
            <p>
              A merchant owner can connect an AI service such as Muse to read
              selected information from that merchant&apos;s Baci store. Each
              connection has its own revocable credential and may be limited to
              selected branches. The available connector tools read orders,
              inventory levels, and summary analytics; they cannot create or
              change orders, products, inventory, payments, refunds, or store
              settings. Baci applies the merchant and branch permissions
              attached to each connection to every request.
            </p>
            <p>
              Baci stores a one-way hash of each connector credential, not the
              raw credential. Connector audit records contain the grant
              reference, requested tool path, response status, and latency; they
              do not contain request or response payloads, credentials, or
              returned store records. Active grant metadata remains while the
              connection is active. After a grant is revoked or expires, its
              metadata is retained for one year; a daily purge removes it once
              it is older than that period. Audit records are retained for one
              year from the request and removed by the same daily purge once
              older than that period. Disconnecting a connection blocks further
              access immediately; its inactive metadata remains subject to that
              retention period.
            </p>
            <p>
              Information returned to an AI service is processed under that
              service&apos;s own terms and privacy policy. Baci does not control
              how the service separately retains information in conversations or
              its systems. Review the service&apos;s privacy information and use
              its account controls for requests to delete information held
              there. For questions about Baci connector records, contact{' '}
              <a href="mailto:privacy@usebaci.com">privacy@usebaci.com</a>.
            </p>

            <h2>Baci Storefront Builder</h2>
            <p>
              When you connect your store to ChatGPT, it can see your store name
              and relevant catalog information, read and edit your private
              storefront code, request builds, view test results and generate
              private preview links. If you start a new store through this flow,
              Baci uses your email to verify your identity and set up your
              account and private store.
            </p>
            <p>
              Keep preview links private. A preview session lasts up to ten
              minutes. An authorized owner can reopen a valid link to start
              another session. Shopping is simulated. The builder cannot publish
              your store, create orders or take payments.
            </p>
            <p>
              Baci saves drafts and build records so you can resume your work.
              ChatGPT can renew its connection automatically. Disconnecting
              stops future access through that connection. It does not delete
              saved work, sign you out of Baci or erase previous conversations.
            </p>
            <p>
              ChatGPT handles information it receives under{' '}
              <a href="https://openai.com/policies/privacy-policy/">
                OpenAI&apos;s privacy policy
              </a>
              . Use ChatGPT controls to manage conversations. For help accessing
              or deleting information Baci holds, email{' '}
              <a href="mailto:privacy@usebaci.com">privacy@usebaci.com</a>.
            </p>

            <h2>Contact Us</h2>
            <p>
              If you have any questions about this Privacy Policy, please
              contact us at{' '}
              <a href="mailto:privacy@usebaci.com">privacy@usebaci.com</a>.
            </p>
          </div>
        </main>
        <PlatformFooter />
      </div>
    </AppBody>
  );
}
