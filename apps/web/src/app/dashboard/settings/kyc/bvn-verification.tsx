'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  type BvnFormValues,
  bvnFormSchema,
} from '@/schemas/bvn-verification-form';
import {
  buildBvnSubmissionSignature,
  formatBvnMismatchMessage,
} from './bvn-verification-helpers';

interface BvnVerificationProps {
  merchantId: string;
  verified: boolean;
  prefillBvn: string | null;
  prefillFirstName: string | null;
  prefillLastName: string | null;
  prefillDateOfBirth: string | null;
  prefillPhone: string | null;
  onVerified: () => void;
}

export function BvnVerification({
  merchantId,
  verified,
  prefillBvn,
  prefillFirstName,
  prefillLastName,
  prefillDateOfBirth,
  prefillPhone,
  onVerified,
}: BvnVerificationProps) {
  const { toast } = useToast();
  const [mismatchError, setMismatchError] = useState<string | null>(null);
  const [lastFailedSignature, setLastFailedSignature] = useState<string | null>(
    null
  );
  // Use local date (not UTC) so the DOB max matches the user's current day.
  const todayIso = new Date().toLocaleDateString('en-CA');

  const form = useForm<BvnFormValues>({
    resolver: zodResolver(bvnFormSchema),
    defaultValues: {
      bvn: prefillBvn ?? '',
      firstName: prefillFirstName ?? '',
      middleName: '',
      lastName: prefillLastName ?? '',
      dateOfBirth: prefillDateOfBirth ?? '',
      mobileNo: prefillPhone ?? '',
    },
  });

  useEffect(() => {
    const subscription = form.watch(() => {
      setMismatchError(null);
    });
    return () => subscription.unsubscribe();
  }, [form]);

  if (verified) {
    return (
      <Alert className="border-green-200 bg-green-50 text-green-800">
        <CheckCircle2 className="size-4 text-green-600" />
        <AlertTitle>Verified</AlertTitle>
        <AlertDescription>Your BVN has been verified.</AlertDescription>
      </Alert>
    );
  }

  const showError = (title: string, description: string) => {
    toast({ variant: 'destructive', title, description });
  };

  const onSubmit = async (values: BvnFormValues) => {
    const signature = buildBvnSubmissionSignature(merchantId, values);
    if (lastFailedSignature !== null && signature === lastFailedSignature) {
      showError(
        'Update your details',
        'Update the mismatched details before trying again.'
      );
      return;
    }

    setMismatchError(null);

    try {
      const trimmedMiddleName = values.middleName?.trim() || undefined;
      const res = await fetchWithCsrf('/api/merchant/verify-bvn', {
        method: 'POST',
        body: JSON.stringify({
          ...values,
          middleName: trimmedMiddleName,
          merchantId,
        }),
      });

      if (res.status === 429) {
        showError(
          'Rate limit exceeded',
          'Too many BVN verification attempts. Please double-check your BVN details and try again later.'
        );
        return;
      }

      if (!res.ok) {
        const errorData = (await res
          .json()
          .catch(() => ({ error: 'Request failed' }))) as { error?: string };
        showError('Error', errorData.error ?? 'Something went wrong.');
        return;
      }

      const data = (await res.json()) as {
        mismatchFields?: string[];
        verified?: boolean;
      };

      if (data.verified === true) {
        setMismatchError(null);
        setLastFailedSignature(null);
        toast({ title: 'Success', description: 'BVN verified successfully.' });
        onVerified();
      } else if (data.verified === false) {
        const message = formatBvnMismatchMessage(data.mismatchFields);
        setMismatchError(message);
        setLastFailedSignature(signature);
        showError('Verification failed', message);
      } else {
        showError(
          'Error',
          'Unexpected response from verification service. Please try again.'
        );
      }
    } catch {
      showError('Error', 'Network error. Please try again.');
    }
  };

  return (
    <div className="space-y-6 p-1">
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <FormField
            control={form.control}
            name="bvn"
            render={({ field }) => (
              <FormItem>
                <FormLabel>BVN</FormLabel>
                <FormControl>
                  <Input
                    placeholder="22123456789"
                    maxLength={11}
                    inputMode="numeric"
                    {...field}
                    onChange={(e) => {
                      field.onChange(e.target.value.replace(/\D/g, ''));
                    }}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="firstName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>First Name</FormLabel>
                <FormControl>
                  <Input placeholder="First name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="middleName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Middle Name (Optional)</FormLabel>
                <FormControl>
                  <Input
                    placeholder="Middle name (if on your BVN)"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="lastName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Last Name</FormLabel>
                <FormControl>
                  <Input placeholder="Last name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="dateOfBirth"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Date of Birth</FormLabel>
                <FormControl>
                  <Input type="date" max={todayIso} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="mobileNo"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Mobile Number</FormLabel>
                <FormControl>
                  <Input
                    type="tel"
                    placeholder="08012345678"
                    maxLength={11}
                    {...field}
                    onChange={(e) => {
                      field.onChange(e.target.value.replace(/\D/g, ''));
                    }}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {mismatchError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertTitle>Verification failed</AlertTitle>
              <AlertDescription>{mismatchError}</AlertDescription>
            </Alert>
          )}

          <Button
            type="submit"
            disabled={form.formState.isSubmitting}
            aria-busy={form.formState.isSubmitting}
          >
            {form.formState.isSubmitting ? (
              <>
                <span className="mr-2 size-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                Verifying…
              </>
            ) : (
              'Verify BVN'
            )}
          </Button>
        </form>
      </Form>
    </div>
  );
}
