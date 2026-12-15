'use client';

import { normalizeInsuranceFlowUrl } from '@baci/shared/insurance';
import { Loader2, ShieldCheck, Upload } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { fetchWithCsrf } from '@/lib/api-client';
import type { ActivatableAssuranceItemDto } from '@/lib/insurance/customer-insurance-data';

interface AssuranceActivationDialogProps {
  item: ActivatableAssuranceItemDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onActivated: () => void;
}

export function AssuranceActivationDialog({
  item,
  open,
  onOpenChange,
  onActivated,
}: AssuranceActivationDialogProps) {
  const [gender, setGender] = useState<'Male' | 'Female'>('Male');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [imei, setImei] = useState(item?.imei || '');
  const [serialNumber, setSerialNumber] = useState(item?.serialNumber || '');
  const [deviceColor, setDeviceColor] = useState(item?.deviceColor || 'Black');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!item) {
    return null;
  }

  const isLaptop = item.deviceType === 'Laptop';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!dateOfBirth) {
      setError('Please enter your date of birth.');
      return;
    }

    const effectiveSerial =
      serialNumber.trim() || (!isLaptop ? imei.trim() : '');
    if (isLaptop && effectiveSerial.length < 10) {
      setError(
        'Laptop protection requires a serial number with at least 10 characters.'
      );
      return;
    }
    if (!isLaptop && !imei.trim() && !effectiveSerial) {
      setError('Please enter your device IMEI or serial number.');
      return;
    }
    if (!photoFile) {
      setError(
        'Please upload a clear photo of your device to activate protection.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.set('orderId', item.orderId);
      formData.set('orderItemId', item.orderItemId);
      formData.set('gender', gender);
      formData.set('dateOfBirth', dateOfBirth);
      if (imei.trim()) formData.set('imei', imei.trim());
      if (effectiveSerial) formData.set('serialNumber', effectiveSerial);
      if (deviceColor.trim()) formData.set('deviceColor', deviceColor.trim());
      formData.set('deviceType', item.deviceType);
      formData.set('deviceMake', item.deviceMake);
      formData.set('deviceModel', item.deviceModel);
      formData.set('devicePhoto', photoFile);

      const response = await fetchWithCsrf('/api/insurance/activate', {
        method: 'POST',
        body: formData,
      });

      const payload = (await response.json()) as {
        error?: string;
        status?: string;
        inspectionLink?: string | null;
      };

      if (!response.ok) {
        throw new Error(payload.error || 'Failed to activate protection.');
      }

      const safeInspectionUrl = normalizeInsuranceFlowUrl(
        payload.inspectionLink
      );
      if (safeInspectionUrl) {
        window.open(safeInspectionUrl, '_blank', 'noopener,noreferrer');
      }

      onActivated();
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to activate protection.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-emerald-600" />
            Activate Ogabassey Assurance
          </DialogTitle>
          <DialogDescription>
            Confirm your KYC details for <strong>{item.name}</strong> (Order #
            {item.orderNumber || item.orderId.slice(0, 8)}). After activation,
            complete the quick pre-loss check to unlock claims.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="assurance-gender">Gender</Label>
              <Select
                value={gender}
                onValueChange={(val) =>
                  setGender(val === 'Female' ? 'Female' : 'Male')
                }
              >
                <SelectTrigger id="assurance-gender">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Male">Male</SelectItem>
                  <SelectItem value="Female">Female</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="assurance-dob">Date of Birth</Label>
              <Input
                id="assurance-dob"
                type="date"
                required
                max={new Date().toISOString().slice(0, 10)}
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
              />
            </div>
          </div>

          {!isLaptop && (
            <div className="space-y-1.5">
              <Label htmlFor="assurance-imei">Device IMEI</Label>
              <Input
                id="assurance-imei"
                placeholder="Dial *#06# on your phone"
                value={imei}
                onChange={(e) => setImei(e.target.value)}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="assurance-serial">
                Serial Number{isLaptop ? ' (min 10 chars)' : ''}
              </Label>
              <Input
                id="assurance-serial"
                placeholder={isLaptop ? 'e.g. C02YM1234567' : 'Device S/N'}
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="assurance-color">Device Color</Label>
              <Input
                id="assurance-color"
                placeholder="e.g. Black"
                value={deviceColor}
                onChange={(e) => setDeviceColor(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="assurance-photo">
              Device Photo (required — clear photo of your actual device)
            </Label>
            <label
              htmlFor="assurance-photo"
              className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground hover:bg-muted/40"
            >
              <Upload className="size-4 shrink-0" />
              <span className="truncate">
                {photoFile
                  ? photoFile.name
                  : 'Choose JPEG, PNG, or WebP (max 5MB)'}
              </span>
            </label>
            <input
              id="assurance-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Activating...
                </>
              ) : (
                'Activate Protection'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
