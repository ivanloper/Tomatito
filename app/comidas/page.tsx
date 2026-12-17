import type { Metadata } from 'next';
import { ComidasSectionClient } from '@/components/SectionPages';

export const metadata: Metadata = {
  title: 'Comidas · Mi Casa',
};

export default function ComidasPage() {
  return <ComidasSectionClient />;
}
