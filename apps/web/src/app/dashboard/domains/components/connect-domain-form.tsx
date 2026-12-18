'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Plus } from 'lucide-react';
import { useForm } from 'react-hook-form';
import z from 'zod';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { DnsVerificationRecordsAlert } from './dns-verification-records-alert';
import { useDomainOnboarding } from './use-domain-onboarding';

const domainSchema = z.object({
  domain: z
    .string()
    .min(1, 'Domain is required')
    .regex(
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i,
      'Invalid domain format (e.g., example.com)'
    )
    .transform((val) => val.trim().toLowerCase()),
});

type DomainFormValues = z.infer<typeof domainSchema>;

export function ConnectDomainForm() {
  const {
    copyToClipboard,
    isRefreshingRecords,
    onboardingState,
    refreshVerificationRecords,
    submitDomain,
  } = useDomainOnboarding();

  const form = useForm<DomainFormValues>({
    resolver: zodResolver(domainSchema),
    defaultValues: { domain: '' },
  });

  const onSubmit = async (data: DomainFormValues) => {
    const succeeded = await submitDomain(data.domain);
    if (succeeded) {
      form.reset();
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect Existing Domain</CardTitle>
        <CardDescription>
          Enter the domain name you own (e.g., example.com) to connect it to
          your store.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="flex gap-2">
            <FormField
              control={form.control}
              name="domain"
              render={({ field }) => (
                <FormItem className="flex-1">
                  <FormControl>
                    <Input
                      placeholder="example.com"
                      {...field}
                      disabled={form.formState.isSubmitting}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? (
                <>
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  Connecting…
                </>
              ) : (
                <>
                  <Plus className="size-4 mr-2" />
                  Connect
                </>
              )}
            </Button>
          </form>
        </Form>

        {onboardingState && (
          <DnsVerificationRecordsAlert
            isRefreshing={isRefreshingRecords}
            onCopy={copyToClipboard}
            onRefresh={refreshVerificationRecords}
            onboardingState={onboardingState}
          />
        )}
      </CardContent>
    </Card>
  );
}
