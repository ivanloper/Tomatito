import type { Metadata } from 'next';
import { MiCompraSectionClient } from '@/components/SectionPages';

export const metadata: Metadata = {
  title: 'Mi compra · Mi Casa',
};

export default function MiCompraPage() {
  return <MiCompraSectionClient />;
}
