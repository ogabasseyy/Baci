import {
  Facebook,
  Ghost,
  Instagram,
  Linkedin,
  Music,
  Twitter,
  Youtube,
} from 'lucide-react';
import type React from 'react';

export type SocialPlatform =
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'twitter'
  | 'youtube'
  | 'linkedin'
  | 'snapchat';

export const DEFAULT_OGABASSEY_SOCIAL_LINKS: Record<string, string> = {
  instagram: 'https://www.instagram.com/ogabasseyy',
  facebook: 'https://www.facebook.com/ogabasseyyy',
  tiktok: 'https://www.tiktok.com/@ogabasseyy',
  twitter: 'https://x.com/ogabasseyy',
  youtube: 'https://www.youtube.com/@ogabassey',
  linkedin: 'https://www.linkedin.com/company/ogabasseyy/',
};

export const SOCIAL_ITEMS: readonly {
  key: SocialPlatform;
  label: string;
  Icon: React.ElementType;
}[] = [
  { key: 'instagram', label: 'Instagram', Icon: Instagram },
  { key: 'facebook', label: 'Facebook', Icon: Facebook },
  { key: 'tiktok', label: 'TikTok', Icon: Music },
  { key: 'twitter', label: 'X (formerly Twitter)', Icon: Twitter },
  { key: 'youtube', label: 'YouTube', Icon: Youtube },
  { key: 'linkedin', label: 'LinkedIn', Icon: Linkedin },
  { key: 'snapchat', label: 'Snapchat', Icon: Ghost },
];

export const MENU_LINKS = [
  ['All Products', '/products'],
  ['Swap / Trade-in', '/swap'],
  ['IMEI Checker', '/imei-check'],
  ['Repairs', '/repairs'],
  ['For Business', '/business'],
  ['Blog', '/blog'],
  ['About Us', '/about'],
] as const;

export const SUPPORT_BASE_LINKS = [
  ['Track Order', '/track-order'],
  ['Help Center', '/faq'],
  ['Contact Us', '/contact'],
  ['Terms of Service', '/terms'],
  ['Privacy Policy', '/privacy'],
] as const;
