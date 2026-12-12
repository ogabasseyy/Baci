import {
  renderSantaEmailHtml,
  renderSantaEmailText,
  type SantaBrandOptions,
  type SantaLayoutParams,
} from './santa-2026-layout';
import type { SantaStickerCard } from './santa-2026-v2-blocks';

export interface SantaCampaignInput extends SantaBrandOptions {
  customerName?: string | null;
}

export interface SantaCampaignEmail {
  id:
    | 'santa-2026-vip-warmup'
    | 'santa-2026-new-customer-intro'
    | 'santa-2026-countdown'
    | 'santa-2026-launch'
    | 'santa-2026-final-hours'
    | 'santa-2026-new-year-2027';
  scheduleWindow: string;
  targetSegment: string;
  subject: string;
  alternateSubject: string;
  previewText: string;
  html: string;
  text: string;
}

export const SANTA_WORKSHOP_STICKERS: SantaStickerCard[] = [
  {
    stampCode: 'STAMP 01',
    title: 'Flagship Phones',
    description: 'Verified iPhones & Samsung deals',
    icon: 'phone',
    bgColor: '#FFF1F2',
    codeColor: '#D62027',
  },
  {
    stampCode: 'STAMP 02',
    title: 'Work Laptops',
    description: 'MacBooks, Dell & iPads',
    icon: 'laptop',
    bgColor: '#ECFDF5',
    codeColor: '#045736',
  },
  {
    stampCode: 'STAMP 03',
    title: 'AI Deal Maker',
    description: 'Instant cart price locks',
    icon: 'sparkle',
    bgColor: '#FEF9C3',
    codeColor: '#9A3412',
  },
  {
    stampCode: 'STAMP 04',
    title: '30% Cheer Plan',
    description: 'Spread balance monthly',
    icon: 'bnpl',
    bgColor: '#E0F2FE',
    codeColor: '#0369A1',
  },
];

export const POST_BLACK_FRIDAY_STICKERS: SantaStickerCard[] = [
  {
    stampCode: 'STAMP 01',
    title: 'Savings Challenge',
    description: 'Starts Sun Dec 13 • 100% yours',
    icon: 'shield',
    bgColor: '#EEF2FF',
    codeColor: '#1E40AF',
  },
  {
    stampCode: 'STAMP 02',
    title: "Santa's SuperQuiz",
    description: 'Free timed rounds • Real prizes (18+)',
    icon: 'sparkle',
    bgColor: '#FEF9C3',
    codeColor: '#9A3412',
  },
  {
    stampCode: 'STAMP 03',
    title: 'AI Deal Maker',
    description: 'Name your wish Dec 22–31',
    icon: 'phone',
    bgColor: '#FFF1F2',
    codeColor: '#D62027',
  },
  {
    stampCode: 'STAMP 04',
    title: '30% Cheer Plan',
    description: 'Spread balance monthly',
    icon: 'bnpl',
    bgColor: '#E0F2FE',
    codeColor: '#0369A1',
  },
];

export const NEW_CUSTOMER_SANTA_STICKERS: SantaStickerCard[] = [
  {
    stampCode: 'STAMP 01',
    title: '1.3M+ Views',
    description: 'Ama Udofa, Maraji, Kagan & more',
    icon: 'sparkle',
    bgColor: '#FEF9C3',
    codeColor: '#9A3412',
  },
  {
    stampCode: 'STAMP 02',
    title: '100% Yours',
    description: 'Every Naira saved stays yours',
    icon: 'shield',
    bgColor: '#ECFDF5',
    codeColor: '#045736',
  },
  {
    stampCode: 'STAMP 03',
    title: 'AI Deal Maker',
    description: 'Negotiate phones & laptops Dec 22–31',
    icon: 'phone',
    bgColor: '#FFF1F2',
    codeColor: '#D62027',
  },
  {
    stampCode: 'STAMP 04',
    title: '30% Cheer Plan',
    description: 'Flexible monthly checkout',
    icon: 'bnpl',
    bgColor: '#E0F2FE',
    codeColor: '#0369A1',
  },
];

export const UPGRADE_TRUST_STICKERS: SantaStickerCard[] = [
  {
    stampCode: 'STAMP 01',
    title: 'Verified Warranty',
    description: 'Optional Ogabassey Assurance',
    icon: 'shield',
    bgColor: '#EEF2FF',
    codeColor: '#1E40AF',
  },
  {
    stampCode: 'STAMP 02',
    title: '30% Cheer Plan',
    description: 'Spread January payments monthly',
    icon: 'bnpl',
    bgColor: '#ECFDF5',
    codeColor: '#045736',
  },
];

export function buildCampaignOutput(
  meta: Omit<SantaCampaignEmail, 'html' | 'text'>,
  layout: SantaLayoutParams
): SantaCampaignEmail {
  return {
    ...meta,
    html: renderSantaEmailHtml(layout),
    text: renderSantaEmailText(layout),
  };
}
