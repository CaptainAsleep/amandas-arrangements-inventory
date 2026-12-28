/**
 * Inventory classification v1.1 (Amanda, December 15, 2026), with her answers
 * of the same day. This file is the brief written as code: the nine fixed
 * categories, the nine color families, every starter list with its exact
 * labels and order, and which fields each category shows.
 *
 * Rules carried from the brief:
 *  - Starter lists are seeded once; Amanda's edits are never overwritten.
 *  - Nothing is inferred or preselected. Every category field is optional.
 *  - A value that stops applying (category or type changed) is kept, hidden
 *    and excluded from filters and counts, until Amanda clears it.
 *  - Characteristics, placements and piece types are shared terms with
 *    per-category availability: one "Frosted" everywhere, offered only where
 *    the brief lists it (answer 2).
 */
import type { Term } from './vocab';

// ---------- categories (fixed: they decide which fields appear) ----------

export const CATEGORIES = [
  { id: 'florals', name: 'Florals' },
  { id: 'greenery', name: 'Greenery' },
  { id: 'vessels', name: 'Vessels' },
  { id: 'garlands', name: 'Garlands' },
  { id: 'wreaths', name: 'Wreaths' },
  { id: 'christmas-trees', name: 'Christmas Trees' },
  { id: 'ornaments', name: 'Ornaments' },
  { id: 'decorative-accessories', name: 'Decorative Accessories' },
  { id: 'finished-arrangements', name: 'Finished Arrangements' },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]['id'];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id) as CategoryId[];
export const isCategoryId = (v: unknown): v is CategoryId => typeof v === 'string' && (CATEGORY_IDS as string[]).includes(v);
export const categoryName = (id: string | null | undefined): string => CATEGORIES.find((c) => c.id === id)?.name ?? '';

// ---------- colors ----------

export const COLOR_FAMILIES = [
  { id: 'neutrals', name: 'Neutrals', all: 'All Neutrals' },
  { id: 'metallics', name: 'Metallics', all: 'All Metallics' },
  { id: 'reds', name: 'Reds', all: 'All Reds' },
  { id: 'pinks', name: 'Pinks', all: 'All Pinks' },
  { id: 'purples', name: 'Purples', all: 'All Purples' },
  { id: 'blues', name: 'Blues', all: 'All Blues' },
  { id: 'greens', name: 'Greens', all: 'All Greens' },
  { id: 'yellows', name: 'Yellows', all: 'All Yellows' },
  { id: 'oranges', name: 'Oranges', all: 'All Oranges' },
] as const;
export type FamilyId = (typeof COLOR_FAMILIES)[number]['id'];

/** A color belongs to one family, or two for a shared shade (Yellow Orange). */
export interface ColorTerm extends Term {
  families: string[];
}

/** A shared term offered only in the categories listed (answer 2). */
export interface ScopedTerm extends Term {
  categories: string[];
}

// ---------- starter lists ----------

/** Stable ids from names: "Ribbon/Bows" → "ribbon-bows", "Small/Mini" → "small-mini". */
export function termId(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const t = (...names: string[]): Term[] => names.map((name) => ({ id: termId(name), name, active: true }));
const scoped = (rows: [string, string[]][]): ScopedTerm[] =>
  rows.map(([name, categories]) => ({ id: termId(name), name, active: true, categories }));

const FAMILY_SHADES: [FamilyId, string[]][] = [
  ['neutrals', ['White', 'Ivory', 'Tan', 'Brown', 'Gray', 'Black']],
  ['metallics', ['Gold', 'Champagne', 'Silver', 'Rose Gold', 'Bronze']],
  ['reds', ['Bright Red', 'Cranberry', 'Deep Red', 'Wine Red', 'Black Cherry']],
  ['pinks', ['Pastel Pink', 'Pink', 'Hot Pink', 'Dusty Rose', 'Coral']],
  ['purples', ['Lilac', 'Purple', 'Deep Purple', 'Plum']],
  ['blues', ['Ice Blue', 'Light Blue', 'Dusty Blue', 'Blue', 'Royal Blue', 'Navy', 'Turquoise', 'Teal']],
  ['greens', ['Green', 'Light Green', 'Dark Green', 'Emerald', 'Sage Green']],
  ['yellows', ['Pale Yellow', 'Yellow', 'Golden Yellow', 'Yellow Orange']],
  ['oranges', ['Yellow Orange', 'Orange', 'Burnt Orange', 'Rust']],
];

/** 45 unique colors; Yellow Orange appears once, in both Yellows and Oranges. */
export const STARTER_COLORS: ColorTerm[] = (() => {
  const out = new Map<string, ColorTerm>();
  for (const [family, shades] of FAMILY_SHADES) {
    for (const name of shades) {
      const id = termId(name);
      const cur = out.get(id);
      if (cur) cur.families.push(family);
      else out.set(id, { id, name, active: true, families: [family] });
    }
  }
  return [...out.values()];
})();

const FL = 'florals';
const GR = 'greenery';
const VE = 'vessels';
const GA = 'garlands';
const WR = 'wreaths';
const TR = 'christmas-trees';
const FA = 'finished-arrangements';

/** Every classification list Amanda can edit, in the brief's order. */
export const STARTER_LISTS = {
  // §3 Placement and height
  placements: scoped([
    ['Floor', [VE, FA]],
    ['Table', [VE, FA]],
    ['Counter', [VE, FA]],
    ['Mantel', [VE, FA]],
    ['Shelf', [VE, FA]],
    ['Hanging', [VE, FA]],
    ['Wall-Mounted', [VE, FA]],
    // "Finished Arrangements additionally offer Above Cabinets"; garlands get only this (§4.4).
    ['Above Cabinets', [FA, GA]],
  ]),
  heights: t('Very Short', 'Short', 'Medium', 'Tall', 'Very Tall'),
  // §3 Florals and Greenery
  physicalForms: t('Stem', 'Bush'),
  stemHeights: t('Short', 'Regular', 'Medium Tall', 'Tall', 'Extra Tall'),
  designRoles: t('Background', 'Filler', 'Focal', 'Body', 'Textural Accent', 'Trailing', 'Softening', 'Accent'),
  // One identity per characteristic, offered per category as listed in §3–§4.
  // Flocked sits after Frosted so each category keeps the brief's order.
  characteristics: scoped([
    ['Small Blooms', [FL, GR]],
    ['Medium Blooms', [FL, GR]],
    ['Large Blooms', [FL, GR]],
    ['Wispy', [FL, GR]],
    ['Feathery', [FL, GR]],
    ['Flexible', [FL, GR, GA]],
    ['Frosted', [FL, GR, GA, WR, TR]],
    ['Flocked', [TR]],
    ['Snowy', [FL, GR, GA, WR]],
    ['Glittered', [FL, GR, GA, WR, TR]],
    ['Metallic', [FL, GR, GA, WR]],
    ['Bouquet', [FA]],
  ]),
  greeneryTypes: t('Pine', 'Broad Leaf', 'Long Leaf', 'Small Leaf', 'Eucalyptus', 'Fern', 'Grass', 'Vine', 'Mixed Greenery'),
  // §3 Lighting and embellishments
  lighting: t('Pre-lit', 'Unlit'),
  embellishments: t('None', 'Berries', 'Pinecones', 'Ornaments', 'Florals', 'Ribbon/Bows', 'Other'),
  // §4.3 Vessels
  vesselTypes: t('Vase', 'Bowl', 'Basket', 'Pitcher', 'Decorative Container'),
  opacities: t('Transparent', 'Translucent', 'Opaque'),
  neckWidths: t('Bud', 'Small', 'Ideal', 'Medium', 'Wide', 'Extra Wide'),
  // §4.4–4.5 Garland and wreath Type: shared terms (Pine, Greenery… mean the same thing on both)
  pieceTypes: scoped([
    ['Pine', [GA, WR]],
    ['Greenery', [GA, WR]],
    ['Leaf', [GA, WR]],
    ['Floral', [GA, WR]],
    ['Berry', [GA, WR]],
    ['Tinsel', [GA]],
    ['Beads', [GA]],
    ['Grapevine', [WR]],
  ]),
  // §4.6 Christmas Trees
  treeProfiles: t('Pencil', 'Slim', 'Standard', 'Wide'),
  lightColors: t('Warm White', 'Cool White', 'Multicolor', 'Color-changing'),
  // §4.7 Ornaments
  ornamentTypes: t('Ball', 'Vertical', 'Shaped', 'Tree Pick'),
  ornamentSizes: t('Small/Mini', 'Regular', 'Large'),
  ornamentStyles: t('Standard', 'Specialty'),
  visualEffects: t('Plain', 'Sparkle', 'Mix'),
  // §4.8 Decorative Accessories
  accessoryTypes: t('Tree Skirt', 'Tree Collar', 'Tree Topper', 'Ribbon', 'Bow', 'Other'),
  topperStyles: t('Star', 'Angel', 'Bow', 'Other'),
  ribbonWiring: t('Wired', 'Unwired'),
  ribbonRemaining: t('Full', 'Mostly Full', 'Half', 'Nearly Empty'),
  // §4.9 Finished Arrangements
  viewingOrientations: t('Front-Facing', 'Three-Sided', 'All-Around', 'From Above', 'From Below'),
} satisfies Record<string, Term[]>;

export type ClassListKey = keyof typeof STARTER_LISTS;
export const CLASS_LIST_KEYS = Object.keys(STARTER_LISTS) as ClassListKey[];
/** Lists whose terms carry per-category availability. */
export const SCOPED_LISTS: ClassListKey[] = ['placements', 'characteristics', 'pieceTypes'];

/** Ids the app's rules depend on (renaming is fine; the id stays). */
export const ID = {
  none: 'none',
  preLit: 'pre-lit',
  ball: 'ball',
  greenery: 'greenery',
  treeSkirt: 'tree-skirt',
  treeCollar: 'tree-collar',
  treeTopper: 'tree-topper',
  ribbon: 'ribbon',
  bow: 'bow',
  allSeasons: 'all-seasons',
  /** In the Height (heights) list; nothing depends on it, listed for clarity. */
} as const;

// ---------- fields ----------

/** A product's classification values, keyed by field. */
export type AttrValue = string | string[] | number | null;
export type Attrs = Record<string, AttrValue>;

export type FieldKind = 'one' | 'many' | 'number' | 'text' | 'fullness';

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  /** The word list a choice field draws from. */
  list?: ClassListKey;
  unit?: string;
  /** Decimals allowed for numbers (tree height in feet). */
  step?: number;
  hint?: string;
}

const F = {
  physicalForm: {
    key: 'physicalForm',
    label: 'Physical Form',
    kind: 'one',
    list: 'physicalForms',
    hint: 'A Bush has several stems joined at one base.',
  },
  stemHeight: { key: 'stemHeight', label: 'Stem Height', kind: 'one', list: 'stemHeights' },
  designRoles: { key: 'designRoles', label: 'Design Roles', kind: 'many', list: 'designRoles' },
  characteristics: { key: 'characteristics', label: 'Characteristics', kind: 'many', list: 'characteristics' },
  fullness: { key: 'fullness', label: 'Fullness', kind: 'fullness' },
  greeneryType: { key: 'greeneryType', label: 'Greenery Type', kind: 'many', list: 'greeneryTypes' },
  vesselType: { key: 'vesselType', label: 'Type', kind: 'one', list: 'vesselTypes' },
  placement: { key: 'placement', label: 'Intended Placement', kind: 'many', list: 'placements' },
  height: { key: 'height', label: 'Height', kind: 'one', list: 'heights' },
  heightIn: { key: 'heightIn', label: 'Actual Height', kind: 'number', unit: 'in', step: 0.25 },
  opacity: { key: 'opacity', label: 'Opacity', kind: 'one', list: 'opacities' },
  neckWidth: {
    key: 'neckWidth',
    label: 'Neck Width',
    kind: 'one',
    list: 'neckWidths',
    hint: 'Judge the narrowest point that holds stems.',
  },
  pieceType: { key: 'pieceType', label: 'Type', kind: 'many', list: 'pieceTypes' },
  lighting: { key: 'lighting', label: 'Lighting', kind: 'one', list: 'lighting' },
  embellishments: { key: 'embellishments', label: 'Embellishments', kind: 'many', list: 'embellishments' },
  lengthFt: { key: 'lengthFt', label: 'Length', kind: 'number', unit: 'ft', step: 0.5 },
  diameterIn: { key: 'diameterIn', label: 'Diameter', kind: 'number', unit: 'in', step: 0.5 },
  treeHeightFt: { key: 'treeHeightFt', label: 'Height', kind: 'number', unit: 'ft', step: 0.1 },
  widthIn: { key: 'widthIn', label: 'Width', kind: 'number', unit: 'in', step: 0.5 },
  depthIn: { key: 'depthIn', label: 'Depth', kind: 'number', unit: 'in', step: 0.5 },
  profile: { key: 'profile', label: 'Profile', kind: 'one', list: 'treeProfiles' },
  lightColor: { key: 'lightColor', label: 'Light Color', kind: 'one', list: 'lightColors' },
  ornamentType: { key: 'ornamentType', label: 'Type', kind: 'one', list: 'ornamentTypes' },
  ornamentSize: { key: 'ornamentSize', label: 'Size', kind: 'one', list: 'ornamentSizes' },
  ornamentStyle: {
    key: 'ornamentStyle',
    label: 'Style',
    kind: 'one',
    list: 'ornamentStyles',
    hint: 'Standard ornaments are interchangeable; Specialty are chosen by design.',
  },
  visualEffect: { key: 'visualEffect', label: 'Visual Effect', kind: 'one', list: 'visualEffects' },
  accessoryType: { key: 'accessoryType', label: 'Type', kind: 'one', list: 'accessoryTypes' },
  topperStyle: { key: 'topperStyle', label: 'Style', kind: 'one', list: 'topperStyles' },
  ribbonWidthIn: { key: 'ribbonWidthIn', label: 'Width', kind: 'number', unit: 'in', step: 0.25 },
  ribbonWiring: { key: 'ribbonWiring', label: 'Wired or Unwired', kind: 'one', list: 'ribbonWiring' },
  ribbonRemaining: { key: 'ribbonRemaining', label: 'Remaining', kind: 'one', list: 'ribbonRemaining' },
  bowSize: { key: 'bowSize', label: 'Approximate Size', kind: 'text', hint: 'In your own words.' },
  viewingOrientation: { key: 'viewingOrientation', label: 'Viewing Orientation', kind: 'many', list: 'viewingOrientations' },
} satisfies Record<string, FieldDef>;

export const ALL_FIELDS: FieldDef[] = Object.values(F);
export const fieldByKey = new Map<string, FieldDef>(ALL_FIELDS.map((f) => [f.key, f]));

const has = (attrs: Attrs, key: string, id: string): boolean => {
  const v = attrs[key];
  return Array.isArray(v) ? v.includes(id) : v === id;
};

/**
 * The fields a product shows for its category, given what's chosen so far
 * (some fields depend on others: Greenery Type on a Greenery garland, Light
 * Color on a pre-lit tree, Style and Visual Effect once an ornament has a type, the accessory
 * type's own row).
 */
export function fieldsFor(category: string | null | undefined, attrs: Attrs = {}): FieldDef[] {
  switch (category) {
    case 'florals':
      return [F.physicalForm, F.stemHeight, F.designRoles, F.characteristics, F.fullness];
    case 'greenery':
      return [F.greeneryType, F.physicalForm, F.stemHeight, F.designRoles, F.characteristics, F.fullness];
    case 'vessels':
      return [F.vesselType, F.placement, F.height, F.heightIn, F.opacity, F.neckWidth];
    case 'garlands':
      return [
        F.pieceType,
        ...(has(attrs, 'pieceType', ID.greenery) ? [F.greeneryType] : []),
        F.fullness,
        F.lighting,
        F.embellishments,
        F.lengthFt,
        F.characteristics,
        F.placement,
      ];
    case 'wreaths':
      return [F.pieceType, F.fullness, F.lighting, F.embellishments, F.diameterIn, F.characteristics];
    case 'christmas-trees':
      return [
        F.treeHeightFt,
        F.widthIn,
        F.profile,
        F.fullness,
        F.lighting,
        ...(has(attrs, 'lighting', ID.preLit) ? [F.lightColor] : []),
        F.embellishments,
        F.characteristics,
      ];
    case 'ornaments':
      // Every ornament type has a style and effect, not only balls (Michael, Dec 28).
      return [F.ornamentType, F.ornamentSize, ...(isBlank(attrs.ornamentType) ? [] : [F.ornamentStyle, F.visualEffect])];
    case 'decorative-accessories': {
      const type = attrs.accessoryType;
      const extra: FieldDef[] =
        type === ID.treeSkirt || type === ID.treeCollar
          ? [F.diameterIn]
          : type === ID.treeTopper
            ? [F.topperStyle, F.lighting, F.heightIn]
            : type === ID.ribbon
              ? [F.ribbonWidthIn, F.ribbonWiring, F.ribbonRemaining]
              : type === ID.bow
                ? [F.bowSize]
                : [];
      return [F.accessoryType, ...extra];
    }
    case 'finished-arrangements':
      return [F.placement, F.height, F.heightIn, F.widthIn, F.depthIn, F.fullness, F.viewingOrientation, F.characteristics];
    default:
      return [];
  }
}

/** Keys that currently apply. Values under other keys are kept but ignored. */
export function applicableKeys(category: string | null | undefined, attrs: Attrs = {}): Set<string> {
  return new Set(fieldsFor(category, attrs).map((f) => f.key));
}

/** A field's value as a list of term ids (empty when blank). */
export function idsOf(v: AttrValue | undefined): string[] {
  if (Array.isArray(v)) return v;
  return typeof v === 'string' && v ? [v] : [];
}

export const isBlank = (v: AttrValue | undefined): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || (typeof v === 'number' && Number.isNaN(v));

/** Saved values that no longer apply after a category or type change (kept until Amanda clears them). */
export function hiddenValues(category: string | null | undefined, attrs: Attrs): string[] {
  const keep = applicableKeys(category, attrs);
  return Object.keys(attrs).filter((k) => !keep.has(k) && !isBlank(attrs[k]));
}

/** The term options a field offers in a category (scoped lists filter by availability). */
export function optionsFor<T extends Term>(field: FieldDef, category: string | null | undefined, list: T[]): T[] {
  if (!field.list || !(SCOPED_LISTS as string[]).includes(field.list)) return list;
  return list.filter((term) => category && ((term as unknown as ScopedTerm).categories ?? []).includes(category));
}

/**
 * Embellishments: None clears the rest; choosing any embellishment removes
 * None (§3). Blank stays blank: "unassessed", never None.
 */
export function toggleEmbellishment(current: string[], id: string): string[] {
  if (current.includes(id)) return current.filter((v) => v !== id);
  if (id === ID.none) return [ID.none];
  return [...current.filter((v) => v !== ID.none), id];
}

/** Fullness labels (§3). Unrated is null, never 0 or 1. */
export const FULLNESS_LABELS = ['Very Sparse', 'Light', 'Moderate', 'Full', 'Exceptionally Full'] as const;

/**
 * Colors named in an item's name, for Amanda to accept or ignore (Dec 15, §8).
 * Whole color names only, longest first, so "Golden Yellow" never suggests
 * Gold or Yellow and "Rose Gold" never suggests Gold. Nothing is saved
 * without her tap.
 */
export function colorsInName(name: string, colors: ColorTerm[]): string[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  let hay = ` ${norm(name)} `;
  const out: string[] = [];
  for (const c of [...colors].filter((x) => x.active).sort((a, b) => b.name.length - a.name.length)) {
    const needle = ` ${norm(c.name)} `;
    if (needle.trim() && hay.includes(needle)) {
      out.push(c.id);
      hay = hay.split(needle).join(' | ');
    }
  }
  return out;
}
