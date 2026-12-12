import '@/app/globals.css';
import type { ReactNode } from 'react';
import { AppSansFont } from '@/app/app-sans-font';
import styles from './consent.module.css';

export default function BuilderConsentLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <AppSansFont>
      <div className={styles.page}>{children}</div>
    </AppSansFont>
  );
}
