import type { Metadata } from 'next';
import { HomeSectionClient } from '@/components/SectionPages';

export const metadata: Metadata = {
  title: 'Inicio · Mi Casa',
};

export default function HomePage() {
  return <HomeSectionClient />;
}
