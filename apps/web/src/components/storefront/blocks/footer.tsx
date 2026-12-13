'use client';

import { Facebook, Instagram, Linkedin, Twitter, Youtube } from 'lucide-react';
import Link from 'next/link';
import { useStorefrontScopedRoute } from '@/components/builder/use-storefront-scoped-route';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isSocialPlatform, normalizeSocialUrl } from '@/lib/social';

export interface FooterProps {
  businessName?: string;
  copyrightText?: string;
  showQuickLinks?: boolean;
  quickLinks?: { label: string; url: string }[];
  socialLinks?: {
    facebook?: string;
    instagram?: string;
    twitter?: string;
    linkedin?: string;
    youtube?: string;
  };
  showNewsletter?: boolean;
  backgroundColor?: string;
  textColor?: string;
}

export function Footer({
  businessName = 'Store',
  copyrightText,
  showQuickLinks = true,
  quickLinks = [],
  socialLinks = {},
  showNewsletter = true,
  backgroundColor,
  textColor,
}: FooterProps) {
  const toStorefrontRoute = useStorefrontScopedRoute();
  const socialIcons: Record<
    string,
    React.ComponentType<{ className?: string }>
  > = {
    facebook: Facebook,
    instagram: Instagram,
    twitter: Twitter,
    linkedin: Linkedin,
    youtube: Youtube,
  };

  return (
    <footer
      className="pt-16 pb-8"
      style={{
        backgroundColor: backgroundColor || '#171717', // neutral-900
        color: textColor || '#FFFFFF',
      }}
    >
      <div className="container mx-auto px-4 md:px-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-12 mb-12">
          {/* Brand Section */}
          <div className="col-span-1 md:col-span-1">
            <h2 className="text-2xl font-bold mb-6">{businessName}</h2>
            <p className="text-neutral-400 text-sm leading-relaxed">
              Premium quality products curated with care. We believe in style,
              sustainability, and customer satisfaction.
            </p>
          </div>

          {/* Quick Links */}
          {showQuickLinks && (
            <div>
              <h3 className="font-semibold mb-6 text-lg">Shop</h3>
              <ul className="space-y-3 text-neutral-400 text-sm">
                <li>
                  <Link
                    href="#products"
                    className="hover:text-white transition-colors"
                  >
                    All Products
                  </Link>
                </li>
                {quickLinks.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={
                        // The scoped URL is already checked. Avoid re-inferring Next’s route union here.
                        toStorefrontRoute(link.url) as never
                      }
                      className="hover:text-white transition-colors"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Support Links (Static for now, could be dynamic) */}
          <div>
            <h3 className="font-semibold mb-6 text-lg">Support</h3>
            <ul className="space-y-3 text-neutral-400 text-sm">
              <li>
                <Link href="#" className="hover:text-white transition-colors">
                  FAQ
                </Link>
              </li>
              <li>
                <Link href="#" className="hover:text-white transition-colors">
                  Shipping & Returns
                </Link>
              </li>
              <li>
                <Link href="#" className="hover:text-white transition-colors">
                  Contact Us
                </Link>
              </li>
            </ul>
          </div>

          {/* Social & Newsletter */}
          <div>
            <h3 className="font-semibold mb-6 text-lg">Stay Connected</h3>
            <div className="flex gap-4 mb-6">
              {Object.entries(socialLinks).map(([platform, url]) => {
                const Icon = socialIcons[platform];
                if (!Icon || !url || !isSocialPlatform(platform)) return null;
                const normalizedUrl = normalizeSocialUrl(url, platform);
                if (!normalizedUrl) return null;
                return (
                  <a
                    key={platform}
                    href={normalizedUrl}
                    className="size-10 bg-[var(--store-primary,#ffffff)]/10 rounded-full flex items-center justify-center hover:bg-[var(--store-primary,#ffffff)] hover:text-[var(--store-primary-text,#000000)] transition-all"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={platform}
                  >
                    <Icon className="size-5" />
                  </a>
                );
              })}
            </div>

            {showNewsletter && (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-neutral-400 mb-2">
                  Subscribe to our newsletter
                </p>
                <div className="flex gap-2">
                  <Input
                    placeholder="Email address"
                    className="bg-white/10 border-white/10 text-white placeholder:text-neutral-500 focus-visible:ring-white/20"
                  />
                  <Button variant="secondary">Join</Button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-white/10 pt-8 flex flex-col md:flex-row justify-between items-center gap-4">
          <p className="text-neutral-500 text-sm">
            {copyrightText || `© ${businessName}. Powered by Baci.`}
          </p>
          <div className="flex gap-6 text-sm text-neutral-500">
            <Link href="#" className="hover:text-white transition-colors">
              Privacy Policy
            </Link>
            <Link href="#" className="hover:text-white transition-colors">
              Terms of Service
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
