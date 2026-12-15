import type React from 'react';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CategoryNavItem } from '@/lib/cached-categories';
import type { SemanticFooterLink } from '../build-footer-category-links';
import { Footer } from '../components/Footer';

interface FooterProps {
  categoryLinks?: readonly SemanticFooterLink[];
  merchant?: MerchantData;
  navigationCategories?: readonly CategoryNavItem[] | null;
  storeSlug?: string;
}

export const OgabasseyFooter: React.FC<FooterProps> = ({
  categoryLinks,
  merchant,
  navigationCategories,
  storeSlug,
}) => {
  return (
    <Footer
      categoryLinks={categoryLinks}
      merchant={merchant}
      navigationCategories={navigationCategories}
      storeSlug={storeSlug}
    />
  );
};
