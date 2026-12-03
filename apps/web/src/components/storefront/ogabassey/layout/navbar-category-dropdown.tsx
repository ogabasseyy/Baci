'use client';

import {
  Gamepad2,
  Headphones,
  Laptop,
  Package,
  Printer,
  Smartphone,
  Watch,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { normalizeStorefrontCategorySlug } from '@/lib/normalize-storefront-category-slug';
import styles from './navbar-category-dropdown.module.css';

interface NavigationCategory {
  name: string;
  slug: string;
}

interface NavbarCategoryDropdownProps {
  basePath: string;
  categories: NavigationCategory[];
  dropdownId: string;
  onClose: () => void;
}

function getCategoryIcon(categoryName: string) {
  const name = categoryName.toLowerCase();
  if (name.includes('phone') || name.includes('smartphone')) {
    return Smartphone;
  }
  if (name.includes('laptop') || name.includes('computer')) {
    return Laptop;
  }
  if (name.includes('gaming') || name.includes('game')) {
    return Gamepad2;
  }
  if (
    name.includes('accessory') ||
    name.includes('audio') ||
    name.includes('speaker') ||
    name.includes('headphone')
  ) {
    return Headphones;
  }
  if (name.includes('printer')) {
    return Printer;
  }
  if (name.includes('tablet')) {
    return Laptop;
  }
  if (name.includes('watch') || name.includes('wearable')) {
    return Watch;
  }
  return Package;
}

export function NavbarCategoryDropdown({
  basePath,
  categories,
  dropdownId,
  onClose,
}: NavbarCategoryDropdownProps) {
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [onClose]);

  return (
    <section
      className={styles.panel}
      id={dropdownId}
      aria-label="Category navigation"
    >
      {categories.length > 0 ? (
        categories.map((category) => {
          const Icon = getCategoryIcon(category.name);
          const normalizedCategorySlug = normalizeStorefrontCategorySlug(
            category.slug
          );

          if (!normalizedCategorySlug) {
            return null;
          }

          return (
            <Link
              key={category.slug}
              href={`${basePath}/${encodeURIComponent(normalizedCategorySlug)}` as `/${string}`}
              prefetch={false}
              onClick={onClose}
              className={styles.link}
            >
              <Icon
                size={18}
                className={styles.icon}
                aria-hidden="true"
              />
              <span className={styles.label}>
                {category.name}
              </span>
            </Link>
          );
        })
      ) : (
        <div className={styles.empty}>
          Loading categories…
        </div>
      )}
    </section>
  );
}
