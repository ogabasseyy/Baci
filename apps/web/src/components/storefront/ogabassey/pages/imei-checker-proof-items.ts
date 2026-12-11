import { BadgeCheck, Lock, ShieldAlert } from 'lucide-react';

export const IMEI_CHECKER_PROOF_ITEMS = [
  {
    body: 'A blacklist check can flag a reported lost or stolen device. Confirm proof of ownership before you pay.',
    icon: ShieldAlert,
    title: 'Check the blacklist status',
  },
  {
    body: 'When supported by your selected check, review activation-lock signals and ask the owner to remove their account before handover.',
    icon: Lock,
    title: 'Review account locks',
  },
  {
    body: 'Compare the reported model and available warranty or activation details with the seller’s description. Coverage depends on the check you select.',
    icon: BadgeCheck,
    title: 'Know what you are buying',
  },
];
