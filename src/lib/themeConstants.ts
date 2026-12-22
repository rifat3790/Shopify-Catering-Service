import { ThemePreset, ThemePresetId, CustomThemeConfig } from './types';

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'emerald',
    name: 'Emerald & Champagne',
    nameBn: 'পান্না ও শ্যাম্পেইন',
    description: 'Calm jade emerald with soft champagne gold on a deep green-black canvas',
    descriptionBn: 'গভীর সবুজাভ-কালো ক্যানভাসে শান্ত জেড পান্না ও নরম শ্যাম্পেইন গোল্ড',
    tag: 'Signature Executive',
    primary: '#4cc9a0',
    primaryLight: '#73d5b5',
    primaryDark: '#3b9d7d',
    primaryRgb: '76, 201, 160',
    accent: '#d8c08e',
    accentLight: '#e1cea7',
    accentDark: '#a8966f',
    accentRgb: '216, 192, 142',
    bgBase: '#0a0f0e',
    bgCard: '#121a18',
    fontHeading: "'Playfair Display', Georgia, serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'sapphire',
    name: 'Sapphire & Ice',
    nameBn: 'নীলকান্তমণি ও আইস ব্লু',
    description: 'Soft sapphire blue with icy aqua highlights on a quiet navy night',
    descriptionBn: 'শান্ত নেভি রাতে নরম স্যাফায়ার নীল ও বরফ-নীল আভা',
    tag: 'Modern Tech',
    primary: '#78a9f8',
    primaryLight: '#96bcfa',
    primaryDark: '#5e84c1',
    primaryRgb: '120, 169, 248',
    accent: '#8fd3e4',
    accentLight: '#a8ddea',
    accentDark: '#70a5b2',
    accentRgb: '143, 211, 228',
    bgBase: '#090d16',
    bgCard: '#111827',
    fontHeading: "'Space Grotesk', 'Inter', system-ui, sans-serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'amethyst',
    name: 'Amethyst & Rose Quartz',
    nameBn: 'অ্যামেথিস্ট ও রোজ কোয়ার্টজ',
    description: 'Gentle lavender amethyst blended with dreamy rose quartz on velvet plum-black',
    descriptionBn: 'মখমলি প্লাম-কালোয় নরম ল্যাভেন্ডার অ্যামেথিস্ট ও স্বপ্নিল রোজ কোয়ার্টজ',
    tag: 'Royal Velvet',
    primary: '#a993f5',
    primaryLight: '#bcabf7',
    primaryDark: '#8473bf',
    primaryRgb: '169, 147, 245',
    accent: '#e7a9c6',
    accentLight: '#ecbcd3',
    accentDark: '#b4849a',
    accentRgb: '231, 169, 198',
    bgBase: '#0d0b15',
    bgCard: '#171424',
    fontHeading: "'Cinzel', 'Playfair Display', Georgia, serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'ruby',
    name: 'Garnet & Rose Gold',
    nameBn: 'গারনেট ও রোজ গোল্ড',
    description: 'Warm dusty garnet with polished rose gold on a deep wine-black canvas',
    descriptionBn: 'গাঢ় ওয়াইন-কালো ক্যানভাসে উষ্ণ গারনেট ও পালিশড রোজ গোল্ড',
    tag: 'Fine Dining',
    primary: '#ec8a8f',
    primaryLight: '#f0a4a8',
    primaryDark: '#b86c70',
    primaryRgb: '236, 138, 143',
    accent: '#e6bc9c',
    accentLight: '#eccbb2',
    accentDark: '#b3937a',
    accentRgb: '230, 188, 156',
    bgBase: '#110b0c',
    bgCard: '#1b1315',
    fontHeading: "'Cinzel', 'Playfair Display', Georgia, serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'arctic',
    name: 'Arctic Teal & Sage',
    nameBn: 'আর্কটিক টিল ও সেজ',
    description: 'Fresh glacier teal with calm sage green on a deep ocean-spruce canvas',
    descriptionBn: 'গভীর সমুদ্র-সবুজ ক্যানভাসে সতেজ টিল ও শান্ত সেজ সবুজ',
    tag: 'Fresh Organic',
    primary: '#5ccbbd',
    primaryLight: '#80d6cc',
    primaryDark: '#489e93',
    primaryRgb: '92, 203, 189',
    accent: '#a9cf9f',
    accentLight: '#bcdab4',
    accentDark: '#84a17c',
    accentRgb: '169, 207, 159',
    bgBase: '#08100f',
    bgCard: '#101a19',
    fontHeading: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'pearl',
    name: 'Porcelain & Jade (Light)',
    nameBn: 'পোর্সেলিন ও জেড (লাইট)',
    description: 'Warm porcelain canvas, crisp white cards, deep jade and a touch of brushed brass',
    descriptionBn: 'উষ্ণ পোর্সেলিন ক্যানভাস, সাদা কার্ড, গাঢ় জেড ও হালকা ব্রাস আভা',
    tag: 'Luxury Executive Light',
    primary: '#0e7c63',
    primaryLight: '#439985',
    primaryDark: '#0b614d',
    primaryRgb: '14, 124, 99',
    accent: '#a7834a',
    accentLight: '#ba9e72',
    accentDark: '#82663a',
    accentRgb: '167, 131, 74',
    bgBase: '#f4f5f1',
    bgCard: '#ffffff',
    fontHeading: "'Playfair Display', Georgia, serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'ivory',
    name: 'Cloud & Sapphire (Light)',
    nameBn: 'ক্লাউড ও নীলকান্তমণি (লাইট)',
    description: 'Airy cloud-white canvas with refined sapphire and a soft iris highlight',
    descriptionBn: 'হালকা মেঘ-সাদা ক্যানভাস, মার্জিত স্যাফায়ার নীল ও নরম আইরিস আভা',
    tag: 'Modern Corporate Light',
    primary: '#3157c8',
    primaryLight: '#5e7cd4',
    primaryDark: '#26449c',
    primaryRgb: '49, 87, 200',
    accent: '#7a68c9',
    accentLight: '#9789d5',
    accentDark: '#5f519d',
    accentRgb: '122, 104, 201',
    bgBase: '#f5f6fa',
    bgCard: '#ffffff',
    fontHeading: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'midnight',
    name: 'Midnight Indigo & Champagne',
    nameBn: 'মিডনাইট ইন্ডিগো ও শ্যাম্পেইন',
    description: 'Soft periwinkle indigo and muted champagne over a calm midnight canvas',
    descriptionBn: 'শান্ত মিডনাইট ক্যানভাসে নরম পেরিউইঙ্কল ইন্ডিগো ও হালকা শ্যাম্পেইন',
    tag: 'Evening Gala',
    primary: '#8e9cf2',
    primaryLight: '#a7b2f5',
    primaryDark: '#6f7abd',
    primaryRgb: '142, 156, 242',
    accent: '#dcc694',
    accentLight: '#e4d3ac',
    accentDark: '#ac9a73',
    accentRgb: '220, 198, 148',
    bgBase: '#0a0b17',
    bgCard: '#131527',
    fontHeading: "'Playfair Display', Georgia, serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'aurora',
    name: 'Aurora Aqua & Lavender',
    nameBn: 'অরোরা অ্যাকোয়া ও ল্যাভেন্ডার',
    description: 'Northern-lights aqua drifting into soft lavender over a deep night sky',
    descriptionBn: 'গভীর রাতের আকাশে নর্দার্ন লাইটসের অ্যাকোয়া ও নরম ল্যাভেন্ডার',
    tag: 'Northern Lights',
    primary: '#62cfc3',
    primaryLight: '#85dad0',
    primaryDark: '#4ca198',
    primaryRgb: '98, 207, 195',
    accent: '#b3a5f0',
    accentLight: '#c4b9f3',
    accentDark: '#8c81bb',
    accentRgb: '179, 165, 240',
    bgBase: '#080c14',
    bgCard: '#101623',
    fontHeading: "'Space Grotesk', 'Inter', system-ui, sans-serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'rosegold',
    name: 'Blush Rose & Peach',
    nameBn: 'ব্লাশ রোজ ও পিচ',
    description: 'Dusty blush rose with warm peach gold on a cosy dark plum',
    descriptionBn: 'আরামদায়ক গাঢ় প্লামে ডাস্টি ব্লাশ রোজ ও উষ্ণ পিচ গোল্ড',
    tag: 'Boutique Blush',
    primary: '#e597a8',
    primaryLight: '#ebaebb',
    primaryDark: '#b37683',
    primaryRgb: '229, 151, 168',
    accent: '#e8c0a2',
    accentLight: '#edceb6',
    accentDark: '#b5967e',
    accentRgb: '232, 192, 162',
    bgBase: '#110c10',
    bgCard: '#1b1419',
    fontHeading: "'Cinzel', 'Playfair Display', Georgia, serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
  {
    id: 'mocha',
    name: 'Mocha Caramel & Clay',
    nameBn: 'মোকা ক্যারামেল ও ক্লে',
    description: 'Cosy café caramel with soft clay terracotta over rich roasted mocha',
    descriptionBn: 'গাঢ় রোস্টেড মোকার উপর ক্যাফে-স্টাইল ক্যারামেল ও নরম ক্লে টেরাকোটা',
    tag: 'Artisan Café',
    primary: '#d9a86c',
    primaryLight: '#e1bb8c',
    primaryDark: '#a98354',
    primaryRgb: '217, 168, 108',
    accent: '#cf9478',
    accentLight: '#daac96',
    accentDark: '#a1735e',
    accentRgb: '207, 148, 120',
    bgBase: '#100d0a',
    bgCard: '#1a1511',
    fontHeading: "'Playfair Display', Georgia, serif",
    fontBody: "'Inter', system-ui, sans-serif",
    previewGradient: '',
  },
];

export function hexToRgb(hex: string): { r: number; g: number; b: number; rgbString: string } {
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean.split('').map(c => c + c).join('');
  }
  const num = parseInt(clean, 16);
  if (isNaN(num) || clean.length !== 6) {
    return { r: 16, g: 185, b: 129, rgbString: '16, 185, 129' };
  }
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return { r, g, b, rgbString: `${r}, ${g}, ${b}` };
}

export function adjustBrightness(hex: string, percent: number): string {
  const { r, g, b } = hexToRgb(hex);
  const factor = 1 + percent / 100;
  const newR = Math.min(255, Math.max(0, Math.round(r * factor)));
  const newG = Math.min(255, Math.max(0, Math.round(g * factor)));
  const newB = Math.min(255, Math.max(0, Math.round(b * factor)));
  return `#${((1 << 24) + (newR << 16) + (newG << 8) + newB).toString(16).slice(1)}`;
}

export function mixHex(a: string, b: string, t: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const ch = (x: number, y: number) => Math.max(0, Math.min(255, Math.round(x * (1 - t) + y * t)));
  const r = ch(A.r, B.r), g = ch(A.g, B.g), bl = ch(A.b, B.b);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}

function relLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relLuminance(a);
  const lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Moves `hex` toward `toward` in small steps until it reaches `ratio` contrast against `against`. */
export function ensureContrast(hex: string, against: string, ratio: number, toward: string): string {
  let c = hex;
  for (let i = 0; i < 40 && contrastRatio(c, against) < ratio; i++) c = mixHex(c, toward, 0.06);
  return c;
}

export function isLightColor(hex: string): boolean {
  if (!hex) return false;
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.45;
}

export function generateThemeCSS(
  primaryHex: string,
  accentHex: string,
  bgBaseHex: string = '#030712',
  bgCardHex: string = '#0b1120',
  fontHeading: string = "'Playfair Display', Georgia, serif",
  fontBody: string = "'Inter', system-ui, sans-serif"
): string {
  const primaryRgb = hexToRgb(primaryHex).rgbString;
  const accentRgb = hexToRgb(accentHex).rgbString;
  const bgBaseRgb = hexToRgb(bgBaseHex).rgbString;
  const bgCardRgb = hexToRgb(bgCardHex).rgbString;

  const primaryLight = adjustBrightness(primaryHex, 20);
  const primaryDark = adjustBrightness(primaryHex, -25);
  const accentLight = adjustBrightness(accentHex, 20);
  const accentDark = adjustBrightness(accentHex, -25);

  const isLight = isLightColor(bgBaseHex);

  // Tonal button colours: same hue family as the primary, tilted only slightly
  // toward the accent, so CTAs look solid and calm instead of two-colour neon.
  let btnFrom: string;
  let btnTo: string;
  if (isLight) {
    btnFrom = ensureContrast(primaryHex, '#ffffff', 4.6, '#000000');
    btnTo = ensureContrast(mixHex(btnFrom, accentHex, 0.55), '#ffffff', 4.6, '#000000');
  } else {
    btnFrom = ensureContrast(mixHex(primaryHex, '#ffffff', 0.06), '#0b1020', 7, '#ffffff');
    btnTo = ensureContrast(mixHex(primaryHex, accentHex, 0.68), '#0b1020', 7, '#ffffff');
  }
  const btnFromRgb = hexToRgb(btnFrom).rgbString;

  if (isLight) {
    // ========================================================
    // LIGHT THEME STYLING & HIGH-CONTRAST ENGINE (A TO Z)
    // ========================================================
    return `
:root {
  --theme-primary: ${primaryHex};
  --theme-primary-hover: ${primaryDark};
  --theme-primary-light: ${primaryLight};
  --theme-primary-dark: ${primaryDark};
  --theme-primary-rgb: ${primaryRgb};

  --theme-accent: ${accentHex};
  --theme-accent-hover: ${accentDark};
  --theme-accent-light: ${accentLight};
  --theme-accent-dark: ${accentDark};
  --theme-accent-rgb: ${accentRgb};

  --theme-bg-base: ${bgBaseHex};
  --theme-bg-base-rgb: ${bgBaseRgb};
  --theme-bg-card: ${bgCardHex};
  --theme-bg-card-rgb: ${bgCardRgb};

  --theme-font-heading: ${fontHeading};
  --theme-font-body: ${fontBody};

  --theme-btn-from: ${btnFrom};
  --theme-btn-to: ${btnTo};
  --theme-btn-rgb: ${btnFromRgb};

  /* Readable deep tones of this theme's own colours for text on light surfaces */
  --tl-primary-ink: color-mix(in srgb, ${primaryHex} 74%, #000);
  --tl-accent-ink: color-mix(in srgb, ${accentHex} 70%, #000);
  --tl-surface: ${bgCardHex};
  --tl-recess: color-mix(in srgb, ${bgBaseHex} 82%, ${primaryHex} 3%);
}

/* 1. Base Canvas & Executive Typography */
body {
  font-family: var(--theme-font-body);
  background-color: var(--theme-bg-base) !important;
  color: #0f172a !important;
  transition: background-color 0.25s ease-in-out;
}

h1, h2, h3, h4, h5, h6, .font-serif, [class*="font-serif"], .font-display, [class*="font-display"] {
  font-family: var(--theme-font-heading) !important;
  color: #0f172a !important;
}

::selection {
  background-color: var(--theme-primary) !important;
  color: #ffffff !important;
}

/* 2. Main Page Background */
main,
[class*="bg-slate-950"] {
  background-color: var(--theme-bg-base) !important;
}

/* 3. Cards, Widgets, Tables & Dialogs -> PURE CRISP WHITE */
[class*="bg-slate-900"],
[class*="dark:bg-slate-900"],
div[class*="bg-slate-900"],
div[class*="dark:bg-slate-900"] {
  background-color: var(--tl-surface) !important;
  color: #0f172a !important;
  border-color: #e2e8f0 !important;
  box-shadow: 0 4px 20px -2px rgba(15, 23, 42, 0.05), 0 1px 3px 0 rgba(15, 23, 42, 0.04) !important;
}

/* 4. Recessed sub-cards & inner areas inside white cards */
[class*="bg-slate-900"] [class*="bg-slate-950"],
[class*="dark:bg-slate-900"] [class*="bg-slate-950"],
[class*="bg-slate-900"] [class*="bg-slate-900"] {
  background-color: var(--tl-recess) !important;
  border-color: #e2e8f0 !important;
}

/* 5. Convert all Dark Card Gradients to Luminous Soft Light Glows */
div[class*="from-emerald-950"],
section[class*="from-emerald-950"],
header[class*="from-emerald-950"],
div[class*="from-slate-950"],
section[class*="from-slate-950"],
div[class*="from-slate-900"],
section[class*="from-slate-900"] {
  background-image: linear-gradient(135deg, rgba(var(--theme-primary-rgb), 0.09), var(--tl-surface) 52%, rgba(var(--theme-accent-rgb), 0.08)) !important;
  background-color: var(--tl-surface) !important;
  border-color: #e2e8f0 !important;
}

/* 6. Sidebar Root & User Profile Card */
aside,
aside [class*="bg-slate-950"],
[class*="bg-slate-950"][class*="border-r"] {
  background-color: var(--tl-surface) !important;
  border-color: #e2e8f0 !important;
}

/* Sidebar User Profile Card */
aside [class*="rounded-2xl"][class*="from-emerald-950"],
aside [class*="rounded-2xl"][class*="bg-slate-100"] {
  background-image: none !important;
  background-color: var(--tl-recess) !important;
  border-color: #cbd5e1 !important;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04) !important;
}

aside [class*="rounded-2xl"][class*="from-emerald-950"] p,
aside [class*="rounded-2xl"][class*="from-emerald-950"] span,
aside [class*="rounded-2xl"][class*="bg-slate-100"] p,
aside [class*="rounded-2xl"][class*="bg-slate-100"] span {
  color: #0f172a !important;
}

/* Sidebar Nav Items */
aside nav a,
aside [class*="text-slate-400"] {
  color: #475569 !important;
}

aside nav a:hover,
aside [class*="hover:bg-slate-900"]:hover {
  background-color: #f1f5f9 !important;
  color: #0f172a !important;
}

/* Active Nav Item */
aside nav a[class*="bg-emerald-900"],
aside nav a[class*="border-emerald-500"],
aside nav a[class*="from-emerald-950"] {
  background-image: linear-gradient(135deg, var(--theme-btn-from), var(--theme-btn-to)) !important;
  color: #ffffff !important;
  border-color: transparent !important;
  box-shadow: 0 6px 16px -6px rgba(var(--theme-btn-rgb), 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.14) !important;
  font-weight: 700 !important;
}

aside nav a[class*="bg-emerald-900"] *,
aside nav a[class*="border-emerald-500"] *,
aside nav a[class*="from-emerald-950"] * {
  color: #ffffff !important;
}

/* 7. Navbar Styling */
header,
header[class*="bg-slate-950"] {
  background-color: rgba(255, 255, 255, 0.95) !important;
  border-color: #e2e8f0 !important;
  box-shadow: 0 4px 20px -2px rgba(15, 23, 42, 0.05) !important;
}

/* 8. Text Readability: Convert White & Silver to Dark Charcoal */
[class*="text-white"]:not(button):not(button *):not(a[class*="from-"]):not(a[class*="from-"] *):not([role="button"]):not([role="button"] *):not(.btn-solid):not(.btn-solid *):not([class*="bg-emerald-600"]):not([class*="bg-emerald-600"] *):not([class*="bg-amber-500"]):not([class*="bg-amber-500"] *):not(tfoot *):not(th) {
  color: #0f172a !important;
}

[class*="text-slate-100"]:not(button):not(button *):not(tfoot *) {
  color: #0f172a !important;
}

[class*="text-slate-200"]:not(button):not(button *):not(tfoot *) {
  color: #1e293b !important;
}

[class*="text-slate-300"]:not(button):not(button *):not(tfoot *) {
  color: #334155 !important;
}

[class*="text-slate-400"]:not(button):not(button *) {
  color: #475569 !important;
}

[class*="text-slate-500"]:not(button):not(button *) {
  color: #64748b !important;
}

/* 9. WCAG AAA High-Contrast Numbers & Metric Highlights */
[class*="text-emerald-400"],
[class*="text-emerald-300"],
[class*="text-teal-400"],
[class*="text-teal-300"] {
  color: var(--tl-primary-ink) !important; /* Deep emerald-700 (7.5:1 AAA contrast) */
}

[class*="text-amber-400"],
[class*="text-amber-300"],
[class*="text-amber-200"],
[class*="text-gold-400"] {
  color: var(--tl-accent-ink) !important; /* Deep amber-700 (6.2:1 AAA contrast) */
}

[class*="text-rose-400"],
[class*="text-rose-300"],
[class*="text-red-400"] {
  color: #be123c !important; /* Deep rose-700 (7.1:1 AAA contrast) */
}

[class*="text-sky-400"],
[class*="text-cyan-400"] {
  color: #0369a1 !important; /* Deep sky-700 (6.5:1 AAA contrast) */
}

/* 10. UNIFIED BUTTONS & ACTIONS ACROSS THE APP */
/* All Primary CTA Buttons share the cohesive brand gradient with pure white text */
button[class*="from-emerald-"],
button[class*="from-teal-"],
button[class*="from-amber-"],
button[class*="from-gold-"],
a[class*="from-emerald-"],
a[class*="from-teal-"],
a[class*="from-amber-"],
[role="button"][class*="from-emerald-"],
[role="button"][class*="from-teal-"],
.btn-solid,
.btn-gradient {
  background-image: linear-gradient(135deg, var(--theme-btn-from), var(--theme-btn-to)) !important;
  color: #ffffff !important;
  border-color: transparent !important;
  box-shadow: 0 6px 18px -8px rgba(var(--theme-btn-rgb), 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.16) !important;
}

button[class*="from-"] *,
a[class*="from-"] *,
[role="button"][class*="from-"] * {
  color: #ffffff !important;
}

/* Bubble Badges Inside Active Buttons / Tabs */
button[class*="from-"] span[class*="rounded-full"],
button[class*="bg-emerald"] span[class*="rounded-full"],
button[class*="bg-amber"] span[class*="rounded-full"],
a[class*="from-"] span[class*="rounded-full"] {
  background-color: rgba(0, 0, 0, 0.32) !important;
  color: #ffffff !important;
  border: 1px solid rgba(255, 255, 255, 0.35) !important;
  font-weight: 700 !important;
}

/* Bubble Badges Inside Inactive Buttons / Tabs */
button:not([class*="from-"]):not([class*="bg-emerald"]):not([class*="bg-amber"]) span[class*="rounded-full"] {
  background-color: #e2e8f0 !important;
  color: #1e293b !important;
  border: 1px solid #cbd5e1 !important;
  font-weight: 700 !important;
}

/* Secondary / Slate / Outline Buttons in Light Mode */
button[class*="bg-slate-800"],
a[class*="bg-slate-800"],
button[class*="bg-slate-900"],
a[class*="bg-slate-900"],
button[class*="bg-slate-950"],
a[class*="bg-slate-950"] {
  background-color: var(--tl-surface) !important;
  border: 1px solid #cbd5e1 !important;
  color: #1e293b !important;
  box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.05) !important;
}

button[class*="bg-slate-800"]:hover,
a[class*="bg-slate-800"]:hover,
button[class*="bg-slate-900"]:hover,
a[class*="bg-slate-900"]:hover,
button[class*="bg-slate-950"]:hover,
a[class*="bg-slate-950"]:hover,
button:not([class*="from-"]):not([class*="bg-emerald"]):not([class*="bg-amber"]):not([class*="bg-rose"]):hover {
  background-color: #f1f5f9 !important;
  border-color: #94a3b8 !important;
  color: #0f172a !important;
}

button:not([class*="from-"]):not([class*="bg-emerald"]):not([class*="bg-amber"]):not([class*="bg-rose"]):hover * {
  color: #0f172a !important;
}

/* Soft Action Pills */
[class*="bg-emerald-950"],
[class*="bg-emerald-500/10"],
[class*="bg-emerald-500/20"] {
  background-color: rgba(var(--theme-primary-rgb), 0.12) !important;
  color: var(--tl-primary-ink) !important;
  border-color: rgba(var(--theme-primary-rgb), 0.3) !important;
}

[class*="bg-amber-950"],
[class*="bg-amber-500/10"],
[class*="bg-amber-500/20"] {
  background-color: rgba(var(--theme-accent-rgb), 0.12) !important;
  color: var(--tl-accent-ink) !important;
  border-color: rgba(var(--theme-accent-rgb), 0.3) !important;
}

[class*="bg-rose-950"],
[class*="bg-rose-500/10"],
[class*="bg-rose-500/20"] {
  background-color: rgba(225, 29, 72, 0.12) !important;
  color: #be123c !important;
  border-color: rgba(225, 29, 72, 0.3) !important;
}

/* 11. Metric Card Badges & Indicators */
span[class*="border-emerald-"][class*="rounded-full"] {
  background-color: rgba(var(--theme-primary-rgb), 0.14) !important;
  color: var(--tl-primary-ink) !important;
  border-color: rgba(var(--theme-primary-rgb), 0.35) !important;
  font-weight: 700 !important;
}

span[class*="border-amber-"][class*="rounded-full"] {
  background-color: rgba(var(--theme-accent-rgb), 0.14) !important;
  color: var(--tl-accent-ink) !important;
  border-color: rgba(var(--theme-accent-rgb), 0.35) !important;
  font-weight: 700 !important;
}

span[class*="border-teal-"][class*="rounded-full"] {
  background-color: rgba(var(--theme-primary-rgb), 0.14) !important;
  color: var(--tl-primary-ink) !important;
  border-color: rgba(var(--theme-primary-rgb), 0.35) !important;
  font-weight: 700 !important;
}

span[class*="border-sky-"][class*="rounded-full"] {
  background-color: rgba(2, 132, 199, 0.14) !important;
  color: #0369a1 !important;
  border-color: rgba(2, 132, 199, 0.35) !important;
  font-weight: 700 !important;
}

/* 12. Date Filter Pills & Tab Bars */
[class*="DateFilterPills"],
div[class*="shadow-inner"][class*="bg-slate-900"],
div[class*="shadow-inner"][class*="bg-slate-100"] {
  background-color: #f1f5f9 !important;
  border-color: #e2e8f0 !important;
  box-shadow: none !important;
}

button[class*="text-slate-400"],
button[class*="text-slate-600"] {
  color: #475569 !important;
}

/* 13. Live Tracker Table Header Banner */
div[class*="from-emerald-950"] h2,
div[class*="from-emerald-950"] [class*="text-amber-200"],
div[class*="from-emerald-950"] [class*="text-amber-300"] {
  color: #0f172a !important;
  font-weight: 700 !important;
}

div[class*="from-emerald-950"] p,
div[class*="from-emerald-950"] [class*="text-emerald-200"] {
  color: var(--tl-primary-ink) !important;
  font-weight: 600 !important;
}

div[class*="from-emerald-950"] div[class*="bg-emerald-800"] {
  background-color: rgba(var(--theme-primary-rgb), 0.14) !important;
  border: 1px solid rgba(var(--theme-primary-rgb), 0.35) !important;
  color: var(--tl-primary-ink) !important;
}

div[class*="from-emerald-950"] div[class*="bg-emerald-800"] span {
  color: var(--tl-primary-ink) !important;
  font-weight: 700 !important;
}

div[class*="from-emerald-950"] div[class*="bg-emerald-800"] span[class*="animate-pulse"] {
  background-color: var(--tl-primary-ink) !important;
}

/* 14. Inputs, Selects & Textareas */
input, select, textarea {
  background-color: var(--tl-surface) !important;
  color: #0f172a !important;
  border-color: #cbd5e1 !important;
}

input::placeholder, textarea::placeholder {
  color: #94a3b8 !important;
}

input:focus, select:focus, textarea:focus {
  border-color: var(--theme-primary) !important;
  box-shadow: 0 0 0 2px rgba(var(--theme-primary-rgb), 0.25) !important;
}

/* 15. Borders & Dividers */
[class*="border-slate-800"],
[class*="border-slate-700"],
[class*="border-slate-900"],
[class*="border-emerald-900"],
[class*="border-emerald-800"],
[class*="border-amber-900"],
[class*="border-amber-800"] {
  border-color: #e2e8f0 !important;
}

/* 16. Tables & Data Grids */
table thead,
table thead tr {
  background-color: var(--tl-recess) !important;
  border-bottom: 2px solid #cbd5e1 !important;
}

table thead th {
  color: #0f172a !important;
  font-weight: 700 !important;
}

table tbody tr {
  border-color: #e2e8f0 !important;
}

table tbody tr:hover {
  background-color: var(--tl-recess) !important;
}

/* Table Footer Summary Row */
table tfoot tr {
  background-color: #064e3b !important;
  border-top: 2px solid #059669 !important;
  color: #ffffff !important;
}

table tfoot td {
  color: #ffffff !important;
}

table tfoot td[class*="text-amber-300"] {
  color: #fde047 !important;
}

table tfoot td[class*="text-emerald-100"],
table tfoot td[class*="text-emerald-200"],
table tfoot td[class*="text-teal-300"] {
  color: #a7f3d0 !important;
}

/* Footnotes & Legends */
div[class*="border-t"] p[class*="italic"] {
  color: #475569 !important;
}
div[class*="border-t"] span[class*="flex"] {
  color: #334155 !important;
}

/* 17. Modals & Dialogs */
[class*="fixed"][class*="z-50"] [class*="bg-slate-900"],
[class*="fixed"][class*="z-[100]"] [class*="bg-slate-900"] {
  background-color: var(--tl-surface) !important;
  border-color: #e2e8f0 !important;
  color: #0f172a !important;
  box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.15) !important;
}

/* 18. Light Scrollbars */
::-webkit-scrollbar-track {
  background: #f1f5f9 !important;
}

::-webkit-scrollbar-thumb {
  background: #cbd5e1 !important;
  border-radius: 9999px;
}

::-webkit-scrollbar-thumb:hover {
  background: #94a3b8 !important;
}
`;
  }

  // ========================================================
  // DARK LUXURY THEME STYLING ENGINE (DEFAULT)
  // ========================================================
  return `
:root {
  --theme-primary: ${primaryHex};
  --theme-primary-hover: ${primaryDark};
  --theme-primary-light: ${primaryLight};
  --theme-primary-dark: ${primaryDark};
  --theme-primary-rgb: ${primaryRgb};

  --theme-accent: ${accentHex};
  --theme-accent-hover: ${accentDark};
  --theme-accent-light: ${accentLight};
  --theme-accent-dark: ${accentDark};
  --theme-accent-rgb: ${accentRgb};

  --theme-bg-base: ${bgBaseHex};
  --theme-bg-base-rgb: ${bgBaseRgb};
  --theme-bg-card: ${bgCardHex};
  --theme-bg-card-rgb: ${bgCardRgb};

  --theme-font-heading: ${fontHeading};
  --theme-font-body: ${fontBody};

  --theme-btn-from: ${btnFrom};
  --theme-btn-to: ${btnTo};
  --theme-btn-rgb: ${btnFromRgb};
}

/* 1. Base Typography & Fonts */
h1, h2, h3, h4, .font-serif, [class*="font-serif"], .font-display, [class*="font-display"] {
  font-family: var(--theme-font-heading) !important;
}

body {
  font-family: var(--theme-font-body);
  background-color: var(--theme-bg-base) !important;
  transition: background-color 0.25s ease-in-out;
}

::selection {
  background-color: var(--theme-primary) !important;
  color: #030712 !important;
}

/* 2. Page Canvas Background */
main,
[class*="bg-slate-950"] {
  background-color: var(--theme-bg-base) !important;
}

/* 3. Cards & Widgets Background */
[class*="bg-slate-900"] {
  background-color: var(--theme-bg-card) !important;
}

/* 4. Recessed Inner Card Areas */
[class*="bg-slate-900"] [class*="bg-slate-950"],
[class*="bg-slate-950"] > [class*="bg-slate-950"] {
  background-color: var(--theme-bg-base) !important;
}

/* 5. Hero Card Gradients */
div[class*="from-emerald-950"],
section[class*="from-emerald-950"],
header[class*="from-emerald-950"] {
  background-color: var(--theme-bg-card, #0b1120) !important;
  background-image: linear-gradient(135deg, rgba(var(--theme-primary-rgb), 0.17), var(--theme-bg-card, #0b1120) 52%, rgba(var(--theme-accent-rgb), 0.11)) !important;
}

/* Sidebar User Profile Card in Dark Mode */
aside [class*="rounded-2xl"][class*="from-emerald-950"],
aside [class*="rounded-2xl"][class*="bg-slate-100"] {
  background-color: var(--theme-bg-card, #0b1120) !important;
  background-image: linear-gradient(135deg, rgba(var(--theme-primary-rgb), 0.12), var(--theme-bg-base, #030712)) !important;
  border-color: rgba(var(--theme-primary-rgb), 0.2) !important;
}

/* 6. Button & CTA Gradients */
button[class*="from-emerald-"],
button[class*="from-teal-"],
a[class*="from-emerald-"],
a[class*="from-teal-"],
[role="button"][class*="from-emerald-"],
[role="button"][class*="from-teal-"],
div[class*="p-[2px]"][class*="from-emerald-"],
div[class*="p-[2px]"][class*="from-teal-"] {
  --tw-gradient-from: var(--theme-btn-from) var(--tw-gradient-from-position) !important;
  --tw-gradient-to: rgba(var(--theme-btn-rgb), 0) var(--tw-gradient-to-position) !important;
  --tw-gradient-stops: var(--tw-gradient-from), var(--tw-gradient-to) !important;
}

button[class*="from-amber-"],
button[class*="from-gold-"],
a[class*="from-amber-"],
a[class*="from-gold-"],
[role="button"][class*="from-amber-"],
[role="button"][class*="from-gold-"],
div[class*="p-[2px]"][class*="from-amber-"],
div[class*="p-[2px]"][class*="from-gold-"] {
  --tw-gradient-from: var(--theme-accent) var(--tw-gradient-from-position) !important;
  --tw-gradient-to: rgba(var(--theme-accent-rgb), 0) var(--tw-gradient-to-position) !important;
  --tw-gradient-stops: var(--tw-gradient-from), var(--tw-gradient-to) !important;
}

button[class*="to-amber-"],
button[class*="to-gold-"],
a[class*="to-amber-"],
a[class*="to-gold-"] {
  --tw-gradient-to: var(--theme-accent) var(--tw-gradient-to-position) !important;
}

/* Brand CTAs (green -> gold in the markup) become one calm tonal gradient */
button[class*="from-emerald-"][class*="to-"],
button[class*="from-teal-"][class*="to-"],
a[class*="from-emerald-"][class*="to-"],
a[class*="from-teal-"][class*="to-"],
[role="button"][class*="from-emerald-"][class*="to-"] {
  --tw-gradient-to: var(--theme-btn-to) var(--tw-gradient-to-position) !important;
  box-shadow: 0 8px 22px -10px rgba(var(--theme-btn-rgb), 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.18) !important;
}

button[class*="to-emerald-"],
button[class*="to-teal-"],
a[class*="to-emerald-"],
a[class*="to-teal-"] {
  --tw-gradient-to: var(--theme-primary) var(--tw-gradient-to-position) !important;
}

button[class*="via-"],
a[class*="via-"] {
  --tw-gradient-stops: var(--tw-gradient-from), color-mix(in srgb, var(--theme-btn-from) 50%, var(--theme-btn-to)) var(--tw-gradient-via-position), var(--tw-gradient-to) !important;
}

/* High contrast text on bright luxury gradients in all themes */
button[class*="from-"],
a[class*="from-"].bg-gradient-to-r {
  color: #0b1020 !important;
  font-weight: 700 !important;
}
button[class*="from-"] svg,
a[class*="from-"].bg-gradient-to-r svg {
  color: #020617 !important;
}

/* 7. Solid Buttons & Pills (excluding fractional opacity tints) */
[class*="bg-emerald-600"]:not([class*="/"]),
[class*="bg-emerald-500"]:not([class*="/"]),
[class*="bg-teal-600"]:not([class*="/"]),
[class*="bg-teal-500"]:not([class*="/"]) {
  background-color: var(--theme-btn-from) !important;
  color: #030712 !important;
}

[class*="bg-amber-400"]:not([class*="/"]),
[class*="bg-amber-500"]:not([class*="/"]),
[class*="bg-gold-500"]:not([class*="/"]),
[class*="bg-gold-400"]:not([class*="/"]) {
  background-color: var(--theme-accent) !important;
  color: #030712 !important;
}

[class*="hover:bg-emerald"]:hover {
  background-color: var(--theme-primary-hover) !important;
}

[class*="hover:bg-amber"]:hover {
  background-color: var(--theme-accent-hover) !important;
}

/* Soft Action Pills */
[class*="bg-emerald-950"] {
  background-color: rgba(var(--theme-primary-rgb), 0.22) !important;
  color: var(--theme-primary-light) !important;
}

[class*="bg-amber-950"] {
  background-color: rgba(var(--theme-accent-rgb), 0.22) !important;
  color: var(--theme-accent-light) !important;
}

/* 8. Text Readability & High-Contrast Metrics */
[class*="text-emerald-400"],
[class*="text-emerald-300"],
[class*="text-emerald-500"],
[class*="text-teal-400"],
[class*="text-teal-300"] {
  color: var(--theme-primary-light) !important;
}

[class*="text-amber-400"],
[class*="text-amber-300"],
[class*="text-amber-200"],
[class*="text-gold-400"] {
  color: var(--theme-accent-light) !important;
}

[class*="text-slate-100"] {
  color: #eef1f5 !important;
}

[class*="text-slate-200"] {
  color: #e2e6ec !important;
}

[class*="text-slate-300"] {
  color: #c9cfd8 !important;
}

[class*="text-slate-400"] {
  color: #a3abb8 !important;
}

[class*="text-slate-500"] {
  color: #858e9c !important;
}

/* 9. Borders & Dividers */
[class*="border-emerald-"] {
  border-color: rgba(var(--theme-primary-rgb), 0.38) !important;
}

[class*="border-amber-"] {
  border-color: rgba(var(--theme-accent-rgb), 0.3) !important;
}

[class*="border-slate-800"],
[class*="border-slate-700"] {
  border-color: rgba(var(--theme-primary-rgb), 0.12) !important;
}

/* 10. Soft Tints & Badges */
[class*="bg-emerald-500/"],
[class*="bg-emerald-400/"],
[class*="bg-teal-500/"] {
  background-color: rgba(var(--theme-primary-rgb), 0.16) !important;
  color: var(--theme-primary-light) !important;
}

[class*="bg-amber-500/"],
[class*="bg-amber-400/"],
[class*="bg-gold-500/"] {
  background-color: rgba(var(--theme-accent-rgb), 0.16) !important;
  color: var(--theme-accent-light) !important;
}
}

/* 11. Inputs, Focus States & Rings */
input, select, textarea {
  background-color: rgba(var(--theme-bg-base-rgb), 0.85) !important;
  border-color: rgba(var(--theme-primary-rgb), 0.28) !important;
}

input:focus, select:focus, textarea:focus {
  border-color: var(--theme-primary) !important;
  box-shadow: 0 0 0 3px rgba(var(--theme-primary-rgb), 0.18) !important;
}

/* 12. Scrollbars */
::-webkit-scrollbar-track {
  background: var(--theme-bg-base) !important;
}

::-webkit-scrollbar-thumb {
  background: rgba(var(--theme-primary-rgb), 0.45) !important;
  border-color: var(--theme-bg-base) !important;
}

::-webkit-scrollbar-thumb:hover {
  background: var(--theme-primary) !important;
}
`;
}
