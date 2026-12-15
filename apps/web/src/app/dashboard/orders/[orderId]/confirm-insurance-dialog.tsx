'use client';

import { inferDeviceMakeFromItem, inferDeviceTypeFromItem } from '@baci/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { uploadImage } from '@/lib/storage';
import type { DeviceInsuranceDetails } from '@/services/insurance';
import type { OrderDetailsItem } from '../order-items';
import { ConfirmInsuranceFormFields } from './confirm-insurance-form-fields';

export type ConfirmInsurancePayload = Omit<
  DeviceInsuranceDetails,
  'customerPhoto'
> & {
  customerPhoto?: string;
};

export type ConfirmOrderPayload =
  | ConfirmInsurancePayload
  | Record<string, never>;

/** `YYYY-MM-DD` from the LOCAL calendar (not UTC), so "today"/"yesterday"
 * match the user's timezone rather than shifting across the date line. */
function toLocalDateOnly(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getMaxDateOfBirth() {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return toLocalDateOnly(yesterday);
}

function isValidPastDateOnly(value: string, maxDate: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    value <= maxDate
  );
}

interface ConfirmInsuranceDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (data: ConfirmOrderPayload) => Promise<void>;
  orderItems: OrderDetailsItem[];
}

export default function ConfirmInsuranceDialog({
  isOpen,
  onClose,
  onConfirm,
  orderItems,
}: ConfirmInsuranceDialogProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  // TODO: Multi-step form for complex insurance flows
  // const [step, setStep] = useState(1); // 1: Details, 2: Review/Submit

  // Form State
  const [imei, setImei] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [gender, setGender] = useState<'Male' | 'Female' | ''>('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [deviceColor, setDeviceColor] = useState('');

  // Files
  const [aboutFiles, setAboutFiles] = useState<File[]>([]);
  // const [idFiles, setIdFiles] = useState<File[]>([]); // Optional/Hidden for now

  // Check if assurance is actually needed (double check)
  const assuranceItems = orderItems.filter((item) => item.hasAssurance);

  // If no assurance items, this shouldn't really be open, but helpful for generic confirm
  const isAssuranceOrder = assuranceItems.length > 0;
  const maxDateOfBirth = getMaxDateOfBirth();

  const handleDeferToCustomerActivation = async () => {
    setLoading(true);
    try {
      await onConfirm({});
      onClose();
    } catch (error) {
      console.error('Confirmation failed', error);
      toast({
        variant: 'destructive',
        title: 'Error',
        description: 'Failed to confirm order. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!isAssuranceOrder) {
      await handleDeferToCustomerActivation();
      return;
    }

    const aboutFile = aboutFiles[0];

    // Validate required fields BEFORE any upload side-effect (no orphan uploads).
    if (!imei || !serialNumber || !aboutFile || !gender || !dateOfBirth) {
      toast({
        variant: 'destructive',
        title: 'Missing Details',
        description:
          'IMEI, Serial Number, Device Photo, Gender and Date of Birth are required for insurance.',
      });
      return;
    }
    if (!isValidPastDateOnly(dateOfBirth, maxDateOfBirth)) {
      toast({
        variant: 'destructive',
        title: 'Invalid Date of Birth',
        description:
          'Enter a valid past date of birth before uploading the device photo.',
      });
      return;
    }

    setLoading(true);
    let objectUrl: string | null = null;
    try {
      // Create a temporary object URL to pass to our upload helper
      // (which expects a URI string and fetch-blobs it)
      objectUrl = URL.createObjectURL(aboutFile);
      const uploadedUrl = await uploadImage(objectUrl, 'images');

      if (!uploadedUrl) {
        toast({
          variant: 'destructive',
          title: 'Upload Failed',
          description: 'Could not upload the device photo. Please try again.',
        });
        return;
      }

      const primaryItem = assuranceItems[0];
      const inferredType = inferDeviceTypeFromItem({ name: primaryItem?.name });
      const payload: ConfirmInsurancePayload = {
        // Insurance fields
        imei,
        serialNumber,
        // Bind to the same item these details describe so the service insures
        // this SKU, not whichever order_items row the DB returns first.
        itemId: primaryItem?.id,
        deviceColor: deviceColor.trim() || 'Black',
        deviceModel: primaryItem?.name || 'Unknown Device',
        deviceMake: inferDeviceMakeFromItem({ name: primaryItem?.name }),
        deviceType:
          inferredType === 'Laptop'
            ? 'Laptop'
            : inferredType === 'Phone'
              ? 'Phone'
              : 'Others',
        deviceValue: primaryItem?.price || 0,
        purchaseDate: toLocalDateOnly(new Date()),
        devicePhotos: {
          about: uploadedUrl,
        },
        // Real policyholder KYC (no longer hardcoded server-side).
        gender,
        dateOfBirth,
        // Optional ID photo placeholder logic handled in service if missing
        customerPhoto: undefined,
      };

      await onConfirm(payload);
      onClose();
    } catch (error) {
      console.error('Confirmation failed', error);
      toast({
        variant: 'destructive',
        title: 'Error',
        description: 'Failed to confirm order. Please try again.',
      });
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[500px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Confirm Order & Activate Insurance</DialogTitle>
          <DialogDescription>
            {isAssuranceOrder
              ? 'This order includes Ogabassey Assurance. Under post-delivery activation, customers supply their own KYC and device photo right after delivery — or you can enter details below to issue now.'
              : 'Confirm this order for processing.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          {isAssuranceOrder && (
            <ConfirmInsuranceFormFields
              loading={loading}
              imei={imei}
              serialNumber={serialNumber}
              gender={gender}
              dateOfBirth={dateOfBirth}
              maxDateOfBirth={maxDateOfBirth}
              deviceColor={deviceColor}
              onDeferToCustomerActivation={handleDeferToCustomerActivation}
              onImeiChange={setImei}
              onSerialNumberChange={setSerialNumber}
              onGenderChange={setGender}
              onDateOfBirthChange={setDateOfBirth}
              onDeviceColorChange={setDeviceColor}
              onAboutFilesSelected={setAboutFiles}
            />
          )}

          {!isAssuranceOrder && (
            <div className="p-4 bg-muted rounded-md text-sm">
              No additional details required for this order. Click confirm to
              proceed.
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={loading} className="gap-2">
            {loading && <Loader2 className="size-4 animate-spin" />}
            {isAssuranceOrder ? 'Confirm & Purchase Policy' : 'Confirm Order'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
