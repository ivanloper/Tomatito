import type { Metadata } from 'next';
import { CercaDeMiSectionClient } from '@/components/SectionPages';

export const metadata: Metadata = {
  title: 'Cerca de mí · Mi Casa',
};

export default function CercaDeMiPage() {
  return <CercaDeMiSectionClient />;
}
