import type { Metadata } from 'next';
import { AjustesSectionClient } from '@/components/SectionPages';

export const metadata: Metadata = {
  title: 'Ajustes · Mi Casa',
};

export default function AjustesPage() {
  return <AjustesSectionClient />;
}
