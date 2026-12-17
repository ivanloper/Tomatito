import type { AppSection } from '@/components/HomeView';

export const SECTION_ROUTES: Record<AppSection, string> = {
  inicio: '/',
  casa: '/mi-casa',
  comidas: '/comidas',
  compra: '/mi-compra',
  cerca: '/cerca-de-mi',
  ajustes: '/ajustes',
  casas: '/mis-casas',
};

export function getSectionFromPathname(pathname: string | null): AppSection {
  if (!pathname) return 'inicio';
  if (pathname.startsWith('/mi-casa')) return 'casa';
  if (pathname.startsWith('/comidas')) return 'comidas';
  if (pathname.startsWith('/mi-compra')) return 'compra';
  if (pathname.startsWith('/cerca-de-mi')) return 'cerca';
  if (pathname.startsWith('/ajustes')) return 'ajustes';
  if (pathname.startsWith('/mis-casas')) return 'casas';
  return 'inicio';
}
