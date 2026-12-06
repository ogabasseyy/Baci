'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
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

const bvnFormSchema = z.object({
  bvn: z.string().regex(/^\d{11}$/, 'BVN must be exactly 11 digits'),
  firstName: z.string().trim().min(1, 'First name is required'),
  middleName: z.string().trim().max(100, 'Middle name is too long').optional(),
  lastName: z.string().trim().min(1, 'Last name is required'),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth is required')
    .refine((val) => {
      const [year, month, day] = val.split('-').map(Number);
      // Use local midnight so this matches the HTML max attribute
      // (which uses toLocaleDateString). Mixing UTC here with local there
      // causes near-midnight off-by-one rejections for users in +UTC zones.
      const date = new Date(year, month - 1, day);
      if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
      ) {
        return false;
      }
      const now = new Date();
      const todayLocal = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate()
      ).getTime();
      return date.getTime() < todayLocal;
    }, 'Date of birth must be a valid past date'),
  mobileNo: z
    .string()
    .regex(/^0\d{10}$/, 'Enter a valid 11-digit phone number starting with 0'),
});

type BvnFormValues = z.input<typeof bvnFormSchema>;

const MISMATCH_FIELD_LABELS: Record<string, string> = {
  name: 'name',
  date_of_birth: 'date of birth',
  mobile_number: 'mobile number',
};

function joinListWithAnd(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function formatBvnMismatchMessage(mismatchFields?: string[]): string {
  if (mismatchFields?.length === 1) {
    if (mismatchFields[0] === 'name') {
      return "Your name doesn't match BVN records. Include your middle name if it appears on your BVN.";
    }
    if (mismatchFields[0] === 'date_of_birth') {
      return "Your date of birth doesn't match BVN records. Please check and try again.";
    }
    if (mismatchFields[0] === 'mobile_number') {
      return "Your mobile number doesn't match the phone number linked to your BVN.";
    }
  }

  const labels = (mismatchFields ?? [])
    .map((field) => MISMATCH_FIELD_LABELS[field])
    .filter((label): label is string => Boolean(label));

  if (labels.length > 1) {
    return `Your ${joinListWithAnd(labels)} don't match BVN records. Double-check your BVN details (including middle name and BVN-linked phone) before trying again.`;
  }

  return "The details don't match BVN records. Please check and try again.";
}

function buildSubmissionSignature(
  merchantId: string,
  values: BvnFormValues
): string {
  return JSON.stringify([
    merchantId,
    values.bvn.trim(),
    values.firstName.trim(),
    values.middleName?.trim() ?? '',
    values.lastName.trim(),
    values.dateOfBirth.trim(),
    values.mobileNo.trim(),
  ]);
}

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

  if (verified) {
    return (
      <Alert className="border-green-200 bg-green-50 text-green-800">
        <CheckCircle2 className="size-4 text-green-600" />
        <AlertTitle>Verified</AlertTitle>
        <AlertDescription>Your BVN has been verified.</AlertDescription>
      </Alert>
    );
  }

  const onSubmit = async (values: BvnFormValues) => {
    const signature = buildSubmissionSignature(merchantId, values);
    if (lastFailedSignature !== null && signature === lastFailedSignature) {
      toast({
        variant: 'destructive',
        title: 'Update your details',
        description: 'Update the mismatched details before trying again.',
      });
      return;
    }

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
        toast({
          variant: 'destructive',
          title: 'Rate limit exceeded',
          description:
            'Too many BVN verification attempts. Please double-check your BVN details and try again later.',
        });
        return;
      }

      const data = (await res
        .json()
        .catch(() => ({ error: 'Request failed' }))) as {
        error?: string;
        mismatchFields?: string[];
        verified?: boolean;
      };

      if (!res.ok) {
        toast({
          variant: 'destructive',
          title: 'Error',
          description: data.error ?? 'Something went wrong.',
        });
        return;
      }

      if (data.verified) {
        setMismatchError(null);
        setLastFailedSignature(null);
        toast({ title: 'Success', description: 'BVN verified successfully.' });
        onVerified();
      } else {
        const message = formatBvnMismatchMessage(data.mismatchFields);
        setMismatchError(message);
        setLastFailedSignature(signature);
        toast({
          variant: 'destructive',
          title: 'Verification failed',
          description: message,
        });
      }
    } catch {
      toast({
        variant: 'destructive',
        title: 'Error',
        description: 'Network error. Please try again.',
      });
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
