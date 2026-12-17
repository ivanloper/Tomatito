import { ExpiryType, StorageLocation, getTodayISO } from './types';

export interface ShelfLifeEstimate {
  /** Estimated shelf life in days from purchase date. Null means no expiry (indefinite). */
  days: number | null;
  /** Calculated YYYY-MM-DD expiry date ('' if days is null). */
  expiryDate: string;
  /** Legal / practical expiry type. */
  expiryType: ExpiryType;
  /** Human-readable range label in Spanish (e.g. "2 a 5 días"). */
  rangeLabel: string;
  /** Short practical note matching the food/product category. */
  guidance: string;
  /** Recommended lead days before expiry for mobile alerts. */
  recommendedLeadDays: number;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function matchesAny(haystack: string, keywords: string[]): boolean {
  return keywords.some((kw) => haystack.includes(kw));
}

export function addDaysToISO(baseIso: string, days: number): string {
  const validBase =
    baseIso && /^\d{4}-\d{2}-\d{2}$/.test(baseIso) ? baseIso : getTodayISO();
  const [y, m, d] = validBase.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + Math.round(days));
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Estimates shelf life & expiry date from product name, category, storage location,
 * and purchase date based on standard EU/Spanish household food & home-product averages.
 */
export function estimateShelfLife(
  name: string,
  category: string,
  location: StorageLocation,
  purchaseDate?: string
): ShelfLifeEstimate {
  const n = normalize(name);
  const cat = normalize(category);
  const baseDate =
    purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) ? purchaseDate : getTodayISO();

  const build = (
    days: number | null,
    expiryType: ExpiryType,
    rangeLabel: string,
    guidance: string,
    recommendedLeadDays = 3
  ): ShelfLifeEstimate => ({
    days,
    expiryDate: days !== null ? addDaysToISO(baseDate, days) : '',
    expiryType: days !== null ? expiryType : 'ninguna',
    rangeLabel,
    guidance,
    recommendedLeadDays,
  });

  // -------------------------------------------------------------------------
  // 1. FROZEN LOCATION OVERRIDE (alimentos guardados en congelador a -18 °C)
  // -------------------------------------------------------------------------
  if (
    location === 'congelador' ||
    cat === 'congelados'
  ) {
    if (
      matchesAny(n, [
        'salmon',
        'atun',
        'caballa',
        'sardina',
        'boqueron',
        'trucha',
        'pescado azul',
        'carne picada',
        'picada',
        'hamburguesa',
        'albondiga',
      ])
    ) {
      return build(
        105,
        'consumo_preferente',
        '3 a 4 meses',
        'Pescado azul y carne picada a -18 °C (~3,5 meses).',
        7
      );
    }
    if (
      cat === 'verduras' ||
      matchesAny(n, [
        'guisante',
        'judia',
        'espinaca',
        'brocoli',
        'coliflor',
        'menestra',
        'verdura',
        'maiz',
        'pechuga',
        'pollo',
        'pavo',
        'solomillo',
        'lomo',
        'ternera',
      ])
    ) {
      return build(
        300,
        'consumo_preferente',
        '8 a 12 meses',
        'Verduras y carnes magras congeladas a -18 °C (~10 meses).',
        7
      );
    }
    return build(
      180,
      'consumo_preferente',
      '3 a 12 meses',
      'Congelados a -18 °C (media estimada: 6 meses).',
      7
    );
  }

  // -------------------------------------------------------------------------
  // 2. NON-FOOD / HOUSEHOLD PRODUCTS (Vida útil / PAO)
  // -------------------------------------------------------------------------
  if (cat.includes('papel') || cat.includes('desechable')) {
    return build(
      null,
      'ninguna',
      'Sin caducidad',
      'Duración indefinida en un lugar seco.',
      0
    );
  }

  if (cat === 'limpieza') {
    return build(
      540,
      'consumo_preferente',
      '1 a 2 años',
      'Vida útil estimada de eficacia química (p. ej. lejía o limpiadores).',
      14
    );
  }

  if (cat.includes('higiene')) {
    return build(
      730,
      'consumo_preferente',
      '12 a 36 meses (o PAO)',
      'Cerrado dura 12–36 meses; una vez abierto revisar símbolo PAO (ej. 12M).',
      14
    );
  }

  if (cat === 'lavanderia' || cat === 'lavandería') {
    if (matchesAny(n, ['polvo', 'en polvo'])) {
      return build(
        1095,
        'consumo_preferente',
        'Hasta 3 años',
        'Detergente en polvo bien cerrado en lugar seco.',
        14
      );
    }
    return build(
      540,
      'consumo_preferente',
      '1 a 2 años',
      'Detergentes líquidos, cápsulas o suavizantes (media: 18 meses).',
      14
    );
  }

  if (cat.includes('otros productos del hogar')) {
    return build(
      null,
      'ninguna',
      'Sin caducidad',
      'Producto del hogar sin fecha de caducidad habitual.',
      0
    );
  }

  // -------------------------------------------------------------------------
  // 3. FRESH & REFRIGERATED FOODS
  // -------------------------------------------------------------------------
  if (cat === 'frutas') {
    if (
      matchesAny(n, [
        'fresa',
        'frambuesa',
        'arandano',
        'mora',
        'cereza',
        'platano',
        'banana',
        'uva',
        'higo',
        'aguacate',
        'melocoton',
        'nectarina',
        'albaricoque',
        'ciruela',
        'fruto rojo',
      ])
    ) {
      return build(
        5,
        'consumo_preferente',
        '5 a 6 días',
        'Fruta delicada (frutos rojos, plátanos o fruta de hueso).',
        2
      );
    }
    if (
      matchesAny(n, [
        'manzana',
        'naranja',
        'limon',
        'mandarina',
        'pomelo',
        'lima',
        'pera',
        'kiwi',
        'granada',
        'citrico',
      ])
    ) {
      return build(
        14,
        'consumo_preferente',
        '10 a 14 días',
        'Manzanas, peras y cítricos aguantan hasta 2 semanas en frío.',
        3
      );
    }
    return build(
      8,
      'consumo_preferente',
      '5 a 14 días',
      'Media estimada para fruta fresca (8 días).',
      3
    );
  }

  if (cat === 'verduras') {
    if (
      matchesAny(n, [
        'lechuga',
        'espinaca',
        'rucula',
        'canonigo',
        'acelga',
        'berro',
        'brote',
        'ensalada',
        'escarola',
        'hoja verde',
        'champinon',
        'seta',
      ])
    ) {
      return build(
        5,
        'caducidad',
        '4 a 5 días',
        'Verduras de hoja verde o setas frescas en nevera.',
        2
      );
    }
    if (
      matchesAny(n, [
        'patata',
        'zanahoria',
        'cebolla',
        'ajo',
        'boniato',
        'batata',
        'remolacha',
        'calabaza',
        'nabo',
        'puerro',
      ])
    ) {
      return build(
        21,
        'consumo_preferente',
        '2 a 4 semanas',
        'Raíces y tubérculos (patatas, zanahorias, cebollas) aguantan varias semanas.',
        5
      );
    }
    return build(
      8,
      'consumo_preferente',
      '5 a 14 días',
      'Verduras frescas en nevera (media estimada: 8 días).',
      3
    );
  }

  if (cat === 'carnes') {
    if (
      matchesAny(n, [
        'picada',
        'pollo',
        'pavo',
        'pechuga',
        'muslo',
        'alita',
        'ave',
        'hamburguesa',
        'salchicha',
        'albondiga',
        'longaniza',
        'carne fresca',
      ])
    ) {
      return build(
        2,
        'caducidad',
        '1 a 2 días',
        'Carne picada y aves en refrigeración (consumir pronto o congelar).',
        1
      );
    }
    if (
      matchesAny(n, [
        'ternera',
        'cerdo',
        'lomo',
        'solomillo',
        'chuleta',
        'entrecot',
        'cordero',
        'costilla',
        'filete',
      ])
    ) {
      return build(
        4,
        'caducidad',
        '3 a 5 días',
        'Piezas enteras de ternera o cerdo en nevera.',
        2
      );
    }
    return build(
      3,
      'caducidad',
      '2 a 5 días',
      'Carne fresca refrigerada (media estimada: 3 días).',
      2
    );
  }

  if (cat === 'pescados') {
    return build(
      2,
      'caducidad',
      '1 a 3 días',
      'Pescado o marisco fresco en la parte más fría de la nevera.',
      1
    );
  }

  if (cat === 'huevos') {
    return build(
      28,
      'consumo_preferente',
      '28 días (norma UE)',
      'Consumo preferente legal de 28 días desde la puesta.',
      4
    );
  }

  if (cat === 'lacteos') {
    const isFreshMilkOrCheese = matchesAny(n, [
      'leche fresca',
      'pasteurizada',
      'queso fresco',
      'requeson',
      'nata fresca',
      'burgos',
      'mozzarella',
      'ricotta',
    ]);
    const isUhtMilk =
      matchesAny(n, ['uht', 'brik', 'tetrabrik']) ||
      (n.includes('leche') && !isFreshMilkOrCheese && location === 'despensa');

    if (isUhtMilk) {
      return build(
        120,
        'consumo_preferente',
        '3 a 6 meses',
        'Leche UHT (brik) cerrada en despensa (~4 meses).',
        7
      );
    }
    if (isFreshMilkOrCheese) {
      return build(
        15,
        'caducidad',
        '15 días',
        'Leche fresca o queso fresco refrigerado.',
        3
      );
    }
    return build(
      21,
      'consumo_preferente',
      '15 a 30 días',
      'Yogures y lácteos refrigerados (media: 21 días).',
      4
    );
  }

  if (cat === 'embutidos') {
    if (
      matchesAny(n, [
        'entero',
        'entera',
        'pieza',
        'fuet',
        'salchichon',
        'chorizo curado',
        'lomo embuchado',
        'jamon iberico',
        'jamon serrano',
        'curado',
      ]) &&
      !matchesAny(n, ['loncha', 'loncheado', 'sobre', 'cocido', 'york', 'pavo'])
    ) {
      return build(
        90,
        'consumo_preferente',
        'Varios meses',
        'Pieza curada entera conservada en lugar fresco y seco (~3 meses).',
        7
      );
    }
    return build(
      21,
      'caducidad',
      '15 a 30 días',
      'Embutido loncheado al vacío o en atmósfera protectora.',
      4
    );
  }

  if (cat === 'panaderia') {
    if (
      matchesAny(n, [
        'molde',
        'biscote',
        'tosta',
        'pico',
        'colin',
        'grisini',
        'industrial',
        'bimbo',
        'hamburguesa',
        'hot dog',
        'tortilla',
        'wrap',
      ])
    ) {
      return build(
        21,
        'consumo_preferente',
        '15 a 30 días',
        'Pan de molde o panadería envasada industrial.',
        4
      );
    }
    return build(
      3,
      'consumo_preferente',
      '2 a 4 días',
      'Pan fresco artesanal (media: 3 días).',
      1
    );
  }

  // -------------------------------------------------------------------------
  // 4. PANTRY (DESPENSA)
  // -------------------------------------------------------------------------
  if (cat === 'pasta y arroz') {
    return build(
      540,
      'consumo_preferente',
      '1 a 2 años',
      'Pasta o arroz en lugar fresco y seco (media: 18 meses).',
      14
    );
  }

  if (cat === 'legumbres') {
    if (matchesAny(n, ['cocid', 'bote', 'tarro', 'cristal', 'conserva', 'lata'])) {
      return build(
        1095,
        'consumo_preferente',
        '2 a 5 años',
        'Legumbres cocidas en bote de cristal cerrado (~3 años).',
        14
      );
    }
    return build(
      540,
      'consumo_preferente',
      '1 a 2 años',
      'Legumbres secas en despensa (~18 meses).',
      14
    );
  }

  if (cat === 'conservas') {
    return build(
      1095,
      'consumo_preferente',
      '2 a 5 años',
      'Conservas en lata o tarro de cristal cerrado (~3 años).',
      14
    );
  }

  if (cat === 'bebidas') {
    if (matchesAny(n, ['agua', 'mineral'])) {
      return build(
        540,
        'consumo_preferente',
        '1 a 2 años',
        'Agua embotellada en lugar fresco y sin luz directa (~18 meses).',
        14
      );
    }
    return build(
      270,
      'consumo_preferente',
      '6 a 12 meses',
      'Refrescos, zumos y bebidas envasadas (~9 meses).',
      7
    );
  }

  // Otros alimentos (galletas, snacks, salsas, aceites, dulces...)
  return build(
    270,
    'consumo_preferente',
    '6 a 12 meses',
    'Productos de despensa cerrados (galletas, salsas, aceites, snacks).',
    7
  );
}

/**
 * Extracts a YYYY-MM-DD local date string from a Firestore Timestamp, Date, or ISO string.
 */
export function extractIsoDateFromTimestamp(ts: unknown): string {
  if (!ts) return '';
  let date: Date | null = null;
  if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ts)) {
    return ts.slice(0, 10);
  } else if (typeof ts === 'object' && ts !== null) {
    const obj = ts as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toDate === 'function') {
      try {
        date = obj.toDate();
      } catch {
        date = null;
      }
    } else if (typeof obj.seconds === 'number') {
      date = new Date(obj.seconds * 1000);
    } else if (typeof obj._seconds === 'number') {
      date = new Date(obj._seconds * 1000);
    }
  }

  if (!date || Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface ResolvedItemExpiry {
  purchaseDate: string;
  expiryDate: string;
  expiryType: ExpiryType;
  expiryEstimated: boolean;
  /** True when the item was stored before automatic shelf-life estimation existed */
  isLegacyFallback: boolean;
  estimate: ShelfLifeEstimate;
}

/**
 * Resolves effective purchase date & expiry date for any inventory item,
 * seamlessly estimating from createdAt for legacy items added prior to auto-expiry.
 */
export function resolveItemExpiry(item: {
  name: string;
  category: string;
  location: StorageLocation;
  purchaseDate?: string;
  expiryDate: string;
  expiryType: ExpiryType;
  expiryEstimated?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}): ResolvedItemExpiry {
  const createdIso =
    extractIsoDateFromTimestamp(item.createdAt) ||
    extractIsoDateFromTimestamp(item.updatedAt);
  const purchaseDate =
    item.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(item.purchaseDate)
      ? item.purchaseDate
      : createdIso;

  const estimate = estimateShelfLife(
    item.name,
    item.category,
    item.location,
    purchaseDate || getTodayISO()
  );

  // If the item already has an explicit saved expiry date, honor it directly
  if (item.expiryType !== 'ninguna' && item.expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(item.expiryDate)) {
    return {
      purchaseDate,
      expiryDate: item.expiryDate,
      expiryType: item.expiryType,
      expiryEstimated: Boolean(item.expiryEstimated),
      isLegacyFallback: false,
      estimate,
    };
  }

  // If the user explicitly saved expiryType='ninguna' with expiryEstimated=false, respect "Sin fecha"
  if (item.expiryEstimated === false) {
    return {
      purchaseDate,
      expiryDate: '',
      expiryType: 'ninguna',
      expiryEstimated: false,
      isLegacyFallback: false,
      estimate,
    };
  }

  // Legacy item (added before auto shelf-life): estimate automatically from purchaseDate or createdAt
  if (estimate.days !== null && estimate.expiryDate) {
    return {
      purchaseDate: purchaseDate || getTodayISO(),
      expiryDate: estimate.expiryDate,
      expiryType: estimate.expiryType,
      expiryEstimated: true,
      isLegacyFallback: true,
      estimate,
    };
  }

  return {
    purchaseDate,
    expiryDate: '',
    expiryType: 'ninguna',
    expiryEstimated: false,
    isLegacyFallback: false,
    estimate,
  };
}

