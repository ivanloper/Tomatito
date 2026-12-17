import { ShoppingCategory } from './types';

export interface FoodIconAsset {
  src: string;
  label: string;
}

const ICONS = {
  fruta: { src: '/images/items/fruta.jpg', label: 'Fruta' },
  verdura: { src: '/images/items/verdura.jpg', label: 'Verdura' },
  carne: { src: '/images/items/carne.jpg', label: 'Carne y embutido' },
  pescado: { src: '/images/items/pescado.jpg', label: 'Pescado' },
  lacteos: { src: '/images/items/lacteos.jpg', label: 'Lácteos' },
  huevos: { src: '/images/items/huevos.jpg', label: 'Huevos' },
  pan: { src: '/images/items/pan.jpg', label: 'Pan y horneados' },
  despensa: { src: '/images/items/despensa.jpg', label: 'Despensa' },
  aceite: { src: '/images/items/aceite.jpg', label: 'Aceite y salsas' },
  bebidas: { src: '/images/items/bebidas.jpg', label: 'Bebidas' },
  congelados: { src: '/images/items/congelados.jpg', label: 'Congelados' },
  limpieza: { src: '/images/items/limpieza.jpg', label: 'Limpieza' },
  higiene: { src: '/images/items/higiene.jpg', label: 'Higiene' },
  dulces: { src: '/images/items/dulces.jpg', label: 'Dulces y snacks' },
} as const satisfies Record<string, FoodIconAsset>;

const KEYWORD_RULES: Array<{ asset: FoodIconAsset; keywords: string[] }> = [
  {
    asset: ICONS.huevos,
    keywords: ['huevo', 'huevos', 'clara'],
  },
  {
    asset: ICONS.dulces,
    keywords: [
      'turron',
      'chocolate',
      'galleta',
      'pastas',
      'polvoron',
      'mazapan',
      'bombones',
      'cacao',
      'nocilla',
      'nutella',
      'mermelada',
      'miel',
      'patatas fritas',
      'snack',
      'frutos secos',
      'almendra',
      'nuez',
      'nueces',
      'cacahuete',
      'pistacho',
      'dulce',
      'bizcocho',
      'magdalena',
      'croissant',
      'bolleria',
      'crema catalana',
    ],
  },
  {
    asset: ICONS.pan,
    keywords: [
      'pan',
      'barra',
      'baguette',
      'molde',
      'tostada',
      'picos',
      'colines',
      'harina',
      'levadura',
      'empanada',
      'masa',
      'tortilla de trigo',
      'fajita',
    ],
  },
  {
    asset: ICONS.aceite,
    keywords: [
      'aceite',
      'vinagre',
      'tomate frito',
      'tomate triturado',
      'salsa',
      'mayonesa',
      'ketchup',
      'mostaza',
      'alioli',
      'pesto',
      'aceituna',
      'especia',
      'pimenton',
      'oregano',
      'pimienta',
      'sal ',
    ],
  },
  {
    asset: ICONS.bebidas,
    keywords: [
      'agua',
      'zumo',
      'cafe',
      'descafeinado',
      'capsula',
      'infusion',
      'manzanilla',
      'tila',
      'te ',
      'refresco',
      'cola',
      'cerveza',
      'vino',
      'cava',
      'sidra',
      'bebida',
      'horchata',
      'batido',
      'gazpacho',
      'salmorejo',
    ],
  },
  {
    asset: ICONS.lacteos,
    keywords: [
      'leche',
      'yogur',
      'queso',
      'mantequilla',
      'margarina',
      'nata',
      'kefir',
      'requeson',
      'cuajada',
      'natilla',
      'flan',
      'mozzarella',
      'parmesano',
      'manchego',
      'cheddar',
      'brie',
      'philadelphia',
    ],
  },
  {
    asset: ICONS.carne,
    keywords: [
      'pollo',
      'pechuga',
      'muslo',
      'pavo',
      'jamon',
      'lomo',
      'ternera',
      'cerdo',
      'carne',
      'filete',
      'solomillo',
      'chuleta',
      'salchicha',
      'chorizo',
      'fuet',
      'salchichon',
      'bacon',
      'panceta',
      'hamburguesa',
      'albondiga',
      'cordero',
      'conejo',
      'embutido',
      'mortadela',
      'york',
      'serrano',
      'iberico',
    ],
  },
  {
    asset: ICONS.pescado,
    keywords: [
      'salmon',
      'merluza',
      'atun',
      'bacalao',
      'dorada',
      'lubina',
      'sardina',
      'boqueron',
      'caballa',
      'trucha',
      'rape',
      'pescado',
      'gamba',
      'langostino',
      'calamar',
      'sepia',
      'pulpo',
      'mejillon',
      'almeja',
      'berberecho',
      'anchoa',
      'marisco',
      'surimi',
    ],
  },
  {
    asset: ICONS.fruta,
    keywords: [
      'manzana',
      'platano',
      'banana',
      'naranja',
      'mandarina',
      'pera',
      'fresa',
      'limon',
      'lima',
      'uva',
      'melon',
      'sandia',
      'melocoton',
      'nectarina',
      'albaricoque',
      'ciruela',
      'cereza',
      'kiwi',
      'pina',
      'mango',
      'aguacate',
      'arandano',
      'frambuesa',
      'granada',
      'caqui',
      'higo',
      'fruta',
    ],
  },
  {
    asset: ICONS.verdura,
    keywords: [
      'tomate',
      'patata',
      'cebolla',
      'ajo',
      'lechuga',
      'espinaca',
      'acelga',
      'pimiento',
      'calabacin',
      'berenjena',
      'zanahoria',
      'pepino',
      'brocoli',
      'coliflor',
      'judia',
      'guisante',
      'champinon',
      'seta',
      'puerro',
      'apio',
      'esparrago',
      'alcachofa',
      'calabaza',
      'repollo',
      'col',
      'rucula',
      'canonigo',
      'ensalada',
      'verdura',
      'hortaliza',
    ],
  },
  {
    asset: ICONS.congelados,
    keywords: [
      'congelad',
      'helado',
      'croqueta',
      'pizza',
      'lasaña',
      'lasana',
      'hielo',
      'san jacobo',
      'nugget',
      'empanadilla',
    ],
  },
  {
    asset: ICONS.limpieza,
    keywords: [
      'detergente',
      'suavizante',
      'lavavajillas',
      'fairy',
      'lejia',
      'friegasuelos',
      'limpiacristales',
      'quitagrasas',
      'amoniaco',
      'estropajo',
      'bayeta',
      'bolsa de basura',
      'bolsas basura',
      'papel aluminio',
      'film',
      'limpieza',
      'ambientador',
      'pastillas lavavajillas',
    ],
  },
  {
    asset: ICONS.higiene,
    keywords: [
      'papel higienico',
      'papel cocina',
      'servilleta',
      'panuelo',
      'gel',
      'champu',
      'jabon',
      'pasta de dientes',
      'dentifrico',
      'cepillo',
      'desodorante',
      'crema',
      'colonia',
      'compresa',
      'tampax',
      'panal',
      'toallita',
      'higiene',
      'cuchilla',
      'afeitar',
    ],
  },
  {
    asset: ICONS.despensa,
    keywords: [
      'arroz',
      'pasta',
      'macarron',
      'espagueti',
      'fideo',
      'lenteja',
      'garbanzo',
      'alubia',
      'azucar',
      'cereal',
      'avena',
      'caldo',
      'conserva',
      'maiz',
      'esparragos',
      'pate',
      'pan rallado',
    ],
  },
];

function normalizeSpanish(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function getFoodIconImage(
  name: string,
  category?: ShoppingCategory | string
): FoodIconAsset {
  const normalized = ` ${normalizeSpanish(name)} `;

  for (const rule of KEYWORD_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      return rule.asset;
    }
  }

  switch (category) {
    case 'Frutas':
      return ICONS.fruta;
    case 'Verduras':
    case 'Fruta y verdura':
      return ICONS.verdura;
    case 'Carnes':
    case 'Embutidos':
    case 'Carnicería':
      return ICONS.carne;
    case 'Pescados':
    case 'Pescadería':
      return ICONS.pescado;
    case 'Huevos':
      return ICONS.huevos;
    case 'Lácteos':
      return ICONS.lacteos;
    case 'Panadería':
      return ICONS.pan;
    case 'Bebidas':
      return ICONS.bebidas;
    case 'Congelados':
      return ICONS.congelados;
    case 'Limpieza':
    case 'Lavandería':
      return ICONS.limpieza;
    case 'Higiene':
    case 'Higiene personal':
    case 'Papel y productos desechables':
      return ICONS.higiene;
    case 'Pasta y arroz':
    case 'Legumbres':
    case 'Conservas':
    case 'Otros alimentos':
    case 'Otros productos del hogar':
    case 'Despensa':
      return ICONS.despensa;
    default:
      return ICONS.despensa;
  }
}
