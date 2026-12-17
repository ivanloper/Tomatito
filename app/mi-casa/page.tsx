import type { Metadata } from 'next';
import { MiCasaSectionClient } from '@/components/SectionPages';

export const metadata: Metadata = {
  title: 'Mi casa · Mi Casa',
};

export default function MiCasaPage() {
  return <MiCasaSectionClient />;
}
