import type { ImeiServiceTierKey } from '@baci/shared/imei';
import { IMEI_SERVICE_LINKS } from './imei-service-links';

export const IMEI_SERVICE_PAGES = [
  {
    slug: 'sim-lock',
    tier: IMEI_SERVICE_LINKS['sim-lock'],
    title: 'iPhone SIM Lock Check',
    description:
      'Check whether an iPhone is locked to a carrier before buying it or switching SIMs.',
    result:
      'The report looks up the iPhone model and SIM lock status. An unlocked result means the phone is not restricted to a single carrier. Check band support and eSIM compatibility separately if you plan to switch networks.',
    limitation:
      'This check does not unlock the iPhone or verify its lost or stolen status.',
  },
  {
    slug: 'blacklist',
    tier: IMEI_SERVICE_LINKS.blacklist,
    title: 'Phone IMEI Blacklist Check',
    description:
      'Check whether a phone has been reported lost or stolen in the records available for its IMEI.',
    result:
      'The report shows the blacklist status available at the time of the check. A flagged phone can be blocked from mobile networks. Ask the seller for proof of purchase before paying.',
    limitation:
      'Reporting can lag, and a clear result does not establish ownership or confirm that the phone is SIM unlocked.',
  },
  {
    slug: 'phone-model',
    tier: IMEI_SERVICE_LINKS['phone-model'],
    title: 'Phone Model Check by IMEI',
    description:
      'Identify the brand and model of a phone using its IMEI before buying, selling, or trading it in.',
    result:
      'The report shows the brand, model, and model number when available. Compare the result with the information in the device settings and the seller’s listing.',
    limitation:
      'A model match does not establish the phone’s condition, blacklist status, or carrier lock status.',
  },
  {
    slug: 'icloud',
    tier: IMEI_SERVICE_LINKS.icloud,
    title: 'iCloud / Find My Check',
    description:
      'Check whether Find My is on before you buy a used iPhone. Find My can keep the device linked to the previous owner’s Apple Account through Activation Lock.',
    result:
      'The report shows the available Find My status for the IMEI. If Find My is on, ask the seller to turn it off and remove the iPhone from their Apple Account before you pay. Set up the device yourself to confirm it can be activated.',
    limitation:
      'This check reports status only. Blacklist and carrier lock status require separate checks.',
  },
  {
    slug: 'samsung',
    tier: IMEI_SERVICE_LINKS.samsung,
    title: 'Samsung IMEI Check',
    description:
      'Look up a Samsung phone’s model by IMEI before buying it used, trading it in, or arranging a repair.',
    result:
      'The report identifies the Samsung phone and shows its model number when available. Compare that number with Settings → About phone and the seller’s listing. It can help you tell apart phones sold under similar Galaxy names.',
    limitation:
      'Use the Samsung Knox Guard check for Knox Guard status and the IMEI Blacklist Check for lost or stolen records. Warranty coverage is a separate lookup.',
  },
  {
    slug: 'tecno-infinix-itel',
    tier: IMEI_SERVICE_LINKS['tecno-infinix-itel'],
    title: 'TECNO, Infinix & itel IMEI Check',
    description:
      'Look up the brand and model of a TECNO, Infinix or itel phone using its IMEI.',
    result:
      'One check serves all three brands. Enter the phone’s IMEI to see the available device details and model number, then compare the report with the phone’s settings or box before paying the seller.',
    limitation:
      'Use the IMEI Blacklist Check for lost or stolen records. Warranty coverage is a separate lookup.',
  },
] as const satisfies readonly {
  slug: keyof typeof IMEI_SERVICE_LINKS;
  tier: ImeiServiceTierKey;
  title: string;
  description: string;
  result: string;
  limitation: string;
}[];
