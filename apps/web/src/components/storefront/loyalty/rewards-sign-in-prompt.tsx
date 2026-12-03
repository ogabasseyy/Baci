'use client';

import { Award, Gift, Sparkles, Trophy } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { asRoute } from '@/lib/routes';

// Signed-out state for the rewards page (split out: 300-line limit).
export function RewardsSignInPrompt({ slug }: { slug: string }) {
  const isDomainRoot = usePathname()?.replace(/\/$/, '') === '/pages/rewards';
  const pathPrefix = isDomainRoot ? '' : `/${slug}`;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 text-store-background-text md:px-6 md:py-16">
      <div className="mb-8 text-center">
        <div className="inline-flex items-center justify-center mb-4 size-14 rounded-full bg-store-primary/10">
          <Sparkles aria-hidden="true" className="size-7 text-store-primary" />
        </div>
        <h1 className="mb-3 text-4xl font-bold tracking-tight md:text-5xl">
          Rewards Program
        </h1>
        <p className="text-muted-foreground max-w-md mx-auto">
          Sign in to your account to view your rewards, earn points, and redeem
          available rewards.
        </p>
      </div>

      <Card className="border-store-border bg-store-background-text/[0.025] shadow-none">
        <CardHeader>
          <CardTitle>Sign in to access rewards</CardTitle>
          <CardDescription>
            Already have an account? Sign in to view your points and rewards.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href={asRoute(
              `${pathPrefix}/account/login?redirect=${pathPrefix}/pages/rewards`
            )}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-store-primary px-5 py-2 font-semibold text-store-primary-text hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-store-primary"
          >
            Sign In to Continue
          </Link>
        </CardContent>
      </Card>

      {/* Show benefits preview */}
      <div className="mt-8">
        <h2 className="text-xl font-semibold mb-4">Member Benefits</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: Sparkles,
              title: 'Earn Points',
              description: 'Get points on every purchase',
            },
            {
              icon: Gift,
              title: 'Redeem Rewards',
              description: 'Exchange points for discounts',
            },
            {
              icon: Trophy,
              title: 'Unlock Tiers',
              description: 'Rise through member levels',
            },
            {
              icon: Award,
              title: 'Exclusive Access',
              description: 'Early access to sales',
            },
          ].map((benefit) => (
            <Card
              key={benefit.title}
              className="border-store-border bg-store-background-text/[0.025] shadow-none"
            >
              <CardContent className="pt-6">
                <div className="flex flex-col items-center text-center">
                  <div className="p-3 bg-store-primary/10 rounded-full mb-3">
                    <benefit.icon
                      aria-hidden="true"
                      className="size-6 text-store-primary"
                    />
                  </div>
                  <h3 className="font-medium mb-1">{benefit.title}</h3>
                  <p className="text-sm text-muted-foreground">
                    {benefit.description}
                  </p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
