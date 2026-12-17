---
name: "Mi Casa · Tu ayudante de cocina y hogar"
version: "3.0.0"
spec: "google-labs-code/design.md"
language: "es"
aesthetic: "Mediterranean Home Companion"
references:
  - "emilkowalski/skills: emil-design-eng, apple-design, mobile-native, pick-ui-library, fix-layout-shift, break-ui, learn-taste"
tokens:
  colors:
    brand: "#0F6B4A"
    brand_hover: "#0B553A"
    brand_active: "#08432E"
    brand_soft: "#DFF3E6"
    brand_soft_hover: "#CEEBD8"
    brand_ink: "#0B4B33"
    brand_line: "#B3DEC4"
    navy: "#0B2F50"
    navy_hover: "#08243E"
    navy_soft: "#EAF1F7"
    navy_line: "#C6D7E7"
    cream: "#FFF6E6"
    cream_hover: "#FCECCF"
    cream_line: "#EED9B3"
    surface: "#FFFFFF"
    canvas: "#F7F9F6"
    surface_subtle: "#FAFCFA"
    surface_muted: "#EEF3EE"
    surface_hover: "#E5ECE6"
    ink: "#17251F"
    ink_secondary: "#64736B"
    ink_muted: "#55665D"
    line: "#E4EAE5"
    line_subtle: "#EEF2EE"
    line_strong: "#C9D4CC"
    success: "#15803D"
    warning: "#B45309"
    warning_ink: "#78350F"
    danger: "#B91C1C"
    danger_soft: "#FEF2F2"
  typography:
    font_display: "Nunito Sans"
    font_sans: "Inter"
    scale:
      display_hero: "clamp(1.75rem, 3vw, 2.35rem)"
      page_title: "1.75rem"
      section_title: "1.125rem"
      card_title: "1rem"
      body: "0.9375rem"
      input_mobile: "1rem"
      meta: "0.8125rem"
  spacing:
    xs: "4px"
    sm: "8px"
    md: "16px"
    lg: "24px"
    xl: "32px"
    container_max: "1152px"
    touch_min: "44px"
    cta_min: "48px"
  radii:
    sm: "8px"
    md: "12px"
    lg: "16px"
    xl: "24px"
    full: "9999px"
  motion:
    press: "140ms"
    popover: "160ms"
    drawer: "240ms"
    ease_out: "cubic-bezier(0.23, 1, 0.32, 1)"
    ease_in_out: "cubic-bezier(0.77, 0, 0.175, 1)"
    ease_drawer: "cubic-bezier(0.32, 0.72, 0, 1)"
---

# DESIGN.md — Mi Casa · Mediterranean Home Companion

## 1. Visión y dirección creativa

**Mi Casa** (con el asistente **Tomatito**) es un producto doméstico mediterráneo pensado para personas de cualquier edad, incluidas personas con poca costumbre tecnológica. Combina la claridad editorial de una revista gastronómica con la sencillez táctil de una aplicación móvil nativa.

- **Concepto:** *Mediterranean Home Companion* — luz natural, calma doméstica, fotografía culinaria auténtica, jerarquía inequívoca y cero ruido técnico.
- **Lo que evitamos siempre:** degradados verdes en todas las tarjetas, *glassmorphism* excesivo, paneles tipo dashboard corporativo, cápsulas/pills repetidas para metadatos estáticos, bordes gruesos laterales (`border-l-4`), emojis como iconografía principal, textos diminutos y animaciones continuas sin propósito.

---

## 2. Sistema de colores oficial

| Token | Hex | Rol visual y contraste |
| :--- | :--- | :--- |
| `--color-brand` | `#0F6B4A` | Acción principal (CTA, estado activo) · 6.3:1 con blanco |
| `--color-navy` | `#0B2F50` | Estructura, anclas editoriales, modo supermercado y barra de Tomatito · 13.7:1 con blanco |
| `--color-brand-soft` | `#DFF3E6` | Fondos suaves de confirmación y acentos tonales |
| `--color-cream` | `#FFF6E6` | Calidez gastronómica mediterránea y avisos suaves |
| `--color-surface` | `#FFFFFF` | Tarjetas, modales y hojas de contenido |
| `--color-canvas` | `#F7F9F6` | Lienzo principal de la aplicación |
| `--color-ink` | `#17251F` | Texto principal y titulares (15.1:1 sobre blanco) |
| `--color-ink-secondary` | `#64736B` | Texto secundario y descripciones (4.87:1 AA sobre blanco) |
| `--color-line` | `#E4EAE5` | Bordes finos de 1px y divisores estructurales |

- **Disciplina de color:** No usar verde en cada bloque. El lienzo `#F7F9F6` y el blanco `#FFFFFF` dominan, `#0B2F50` aporta estructura y seriedad, `#FFF6E6` y `#DFF3E6` dan calidez mediterránea, y `#0F6B4A` guía la acción principal.
- **Estados semánticos:** Siempre acompañados de texto explícito e icono de `lucide-react` (nunca solo por color).

---

## 3. Tipografía y estabilidad de diseño (`fix-layout-shift`)

- **Titulares y marca (`--font-display`):** `Nunito Sans` (`600`, `700`, `800`) cargada con `next/font/google` (`display: swap` + ajuste automático de métricas para eliminar CLS).
- **Datos, cantidades y cuerpo (`--font-sans`):** `Inter` (`400`, `500`, `600`, `700`) con cifras tabulares obligatorias (`tabular-nums`) en cantidades, euros, distancias, tiempos y contadores.
- **Formularios móviles:** Mínimo `16px` (`text-base`) en todos los `<input>`, `<select>` y `<textarea>` para prevenir el zoom automático de iOS Safari sin desactivar nunca el zoom del navegador.

---

## 4. Biblioteca de componentes globales (`components/ui/primitives.tsx`)

Evaluación según `pick-ui-library`: se mantienen `lucide-react`, `motion`, `clsx` y `tailwind-merge` ya instalados en `package.json`, sin añadir librerías redundantes ni inflar el bundle.

Primitivas compartidas:
- `Button` (`primary | navy | tonal | cream | secondary | ghost | danger | dangerSoft`, `sm | md | lg | icon`, `active:scale-[0.97]`, `duration-150`, sin `transition-all`).
- `IconButton` (mínimo `44×44px`, etiqueta accesible obligatoria).
- `PageHeader`, `SurfaceCard` (`default | cream | navy | brandSoft`), `SectionHeader`.
- `SegmentedControl` (control táctil segmentado con pestaña activa elevada).
- `FieldInput`, `FieldSelect`, `FieldTextarea`, `FieldLabel` (`text-base` 16px, foco accesible).
- `QuantityStepper` (`− / valor tabular / +` con objetivos de 44–48px).
- `StatusBanner`, `StatusBadge` (texto semántico limpio con icono opcional, sin abuso de cápsulas).
- `EmptyState`, `ErrorState`, `LoadingState`, `SkeletonCard`, `ModalShell` (`100dvh` + bloqueo de scroll del fondo + `safe-area-inset-bottom`), `ConfirmationDialog`.

---

## 5. Fotografía gastronómica (`public/images/`)

Fotografía realista de luz natural con encuadres consistentes, dimensiones reservadas (`aspect-*` / `width` + `height`) y fallback visual seguro:
- `/images/hero-kitchen.jpg` — Encimera mediterránea con aceite de oliva, tomates, pan artesano y verduras (Inicio y bienvenida).
- `/images/recipe-verduras.jpg` — Verduras asadas con garbanzos y albahaca.
- `/images/recipe-desayuno.jpg` — Tostada con tomate y aceite junto a yogur natural con fruta y avena.
- `/images/recipe-postre.jpg` — Manzana y pera asadas con avena, nueces y yogur natural.
- `/images/recipe-carne.jpg`, `/images/recipe-pescado.jpg`, `/images/recipe-huevos.jpg`, `/images/recipe-cuchara.jpg`.
- `/images/items/*` (14 miniaturas reales de alimentos y hogar) + `/logo-mi-casa.jpg` y `/chef-tomate-*.png`.

---

## 6. Motion Design y experiencia móvil nativa (`emil-design-eng` + `mobile-native`)

- **Propósito sobre decoración:** No se animan entradas repetitivas en listas ni tarjetas de uso frecuente. Las animaciones se reservan para feedback táctil (`scale(0.97)` en `140ms`), apertura de modales/hojas (`--ease-drawer`), confirmaciones y cambio de paso en Modo Cocina.
- **Propiedades seguras:** Solo `transform` y `opacity`; prohibido `transition: all` y `scale(0)`.
- **Plataforma móvil:** `viewport-fit=cover`, `100dvh`/`100svh`, `env(safe-area-inset-*)`, `touch-action: manipulation`, `-webkit-tap-highlight-color: transparent`, `overscroll-behavior: none`, `hover:` protegido por `@media (hover: hover)` de Tailwind v4 y respeto estricto a `prefers-reduced-motion`.

---

## 7. Pruebas de resiliencia (`break-ui`) y decisiones aprobadas (`learn-taste`)

- **Modo de pruebas de datos extremos (solo desarrollo):** Disponible mediante `?preview=empty | one | worst | stress` únicamente cuando `NODE_ENV !== 'production'` para auditar inventario vacío, 1 producto, textos largos/cantidades extremas y 200–1.000 filas sin tocar datos reales de Firestore ni exponerse en producción.
- **Decisiones de diseño aprobadas (`learn-taste`):**
  1. Conservar el logotipo de **Mi Casa** y el icono cercano (no infantil) de **Tomatito**.
  2. Priorizar la acción **«¿Qué puedo cocinar?»** como ancla visual principal en Inicio con fotografía culinaria real.
  3. Mantener el acceso privado restringido a las dos cuentas autorizadas, sin registros públicos ni mutaciones automáticas de inventario sin confirmación.
  4. Priorizar sencillez para personas poco tecnológicas por encima de cualquier efecto visual o densidad de métricas.
- **Limitación documentada:** Las pruebas de interacción táctil real en hardware iOS/Android físico requieren abrir la URL en un teléfono real; en este entorno se han verificado las reglas CSS nativas, la respuesta HTTP, la estabilidad de diseño y los estados extremos en desarrollo.
