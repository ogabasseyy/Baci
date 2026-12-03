import type { ImeiIdentifierType } from '@baci/shared/imei';

const IMEI_STEPS = [
  'Dial *#06#',
  'Copy the 15-digit number',
  'Paste above & verify',
];
const SERIAL_STEPS = [
  'Check device settings or the original packaging',
  'Copy the serial number',
  'Paste above & verify',
];
const BOTH_STEPS = [
  'Find your IMEI or serial in device settings',
  'Copy the identifier for your selected check',
  'Paste above & verify',
];

export function ImeiCheckerFindImei({
  identifier = 'imei',
}: {
  identifier?: ImeiIdentifierType;
}) {
  const steps =
    identifier === 'serial'
      ? SERIAL_STEPS
      : identifier === 'both'
        ? BOTH_STEPS
        : IMEI_STEPS;
  const label =
    identifier === 'serial'
      ? 'serial number'
      : identifier === 'both'
        ? 'IMEI or serial number'
        : 'IMEI';
  return (
    <div className="mt-6 text-center">
      <p className="text-sm text-gray-500 mb-3">How to find your {label}:</p>
      <div className="flex flex-col md:flex-row items-center justify-center gap-4 md:gap-8 text-sm text-gray-600">
        {steps.map((step, index) => (
          <div className="flex items-center gap-2" key={step}>
            <span className="size-7 bg-[var(--store-primary)]/10 text-store-primary rounded-full flex items-center justify-center text-xs font-bold shrink-0">
              {index + 1}
            </span>
            <span>{step}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
