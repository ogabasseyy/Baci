import { Button } from '@/components/ui/button';
import { FileUploader } from '@/components/ui/file-uploader';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface ConfirmInsuranceFormFieldsProps {
  loading: boolean;
  imei: string;
  serialNumber: string;
  gender: 'Male' | 'Female' | '';
  dateOfBirth: string;
  maxDateOfBirth: string;
  deviceColor: string;
  onDeferToCustomerActivation: () => void;
  onImeiChange: (value: string) => void;
  onSerialNumberChange: (value: string) => void;
  onGenderChange: (value: 'Male' | 'Female' | '') => void;
  onDateOfBirthChange: (value: string) => void;
  onDeviceColorChange: (value: string) => void;
  onAboutFilesSelected: (files: File[]) => void;
}

export function ConfirmInsuranceFormFields({
  loading,
  imei,
  serialNumber,
  gender,
  dateOfBirth,
  maxDateOfBirth,
  deviceColor,
  onDeferToCustomerActivation,
  onImeiChange,
  onSerialNumberChange,
  onGenderChange,
  onDateOfBirthChange,
  onDeviceColorChange,
  onAboutFilesSelected,
}: ConfirmInsuranceFormFieldsProps) {
  return (
    <>
      <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-900">
        <p className="font-medium mb-2">
          Recommended (Option B): Confirm now and let the customer activate
          protection after delivery.
        </p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onDeferToCustomerActivation}
          disabled={loading}
        >
          Confirm Order (Customer Activates After Delivery)
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="imei">IMEI Number *</Label>
          <Input
            id="imei"
            placeholder="Enter IMEI 1"
            value={imei}
            onChange={(e) => onImeiChange(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="serial">Serial Number *</Label>
          <Input
            id="serial"
            placeholder="Enter Serial Number"
            value={serialNumber}
            onChange={(e) => onSerialNumberChange(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="gender">Gender *</Label>
          <select
            id="gender"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={gender}
            onChange={(e) =>
              onGenderChange(e.target.value as 'Male' | 'Female' | '')
            }
          >
            <option value="">Select…</option>
            <option value="Male">Male</option>
            <option value="Female">Female</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="dob">Date of Birth *</Label>
          <Input
            id="dob"
            type="date"
            max={maxDateOfBirth}
            value={dateOfBirth}
            onChange={(e) => onDateOfBirthChange(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="device-color">Device Color (Optional)</Label>
        <Input
          id="device-color"
          placeholder="e.g. Black, Silver, Gold"
          value={deviceColor}
          onChange={(e) => onDeviceColorChange(e.target.value)}
        />
      </div>

      <div className="space-y-2">
        <Label>Device "About" Screen *</Label>
        <div className="text-xs text-muted-foreground mb-2">
          Upload a screenshot of Settings {'>'} About Phone showing IMEI/Serial.
        </div>
        <FileUploader
          maxFiles={1}
          onFilesSelected={onAboutFilesSelected}
          accept={{ 'image/*': ['.png', '.jpg', '.jpeg'] }}
          className="h-32"
        />
      </div>
    </>
  );
}
