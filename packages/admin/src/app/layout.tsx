import './globals.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { AdminShell } from '../components/AdminShell';

export const metadata: Metadata = {
  title: 'Orkestra Admin',
  description: 'Marketplace agent onay paneli',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="tr">
      <body>
        <AdminShell>{children}</AdminShell>
      </body>
    </html>
  );
}
