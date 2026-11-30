/**
 * SafeKinect colors. This is the only file that defines colors: every screen and component uses `colors` from here.
 *
 * Each color has one job. Terracotta and cream dominate; the others appear in small doses where they carry meaning.
 *   Terracotta   buttons and actions (white text)
 *   Apricot      stars, % fit, highlights (always dark text)
 *   Dusty rose   likes, hearts, "It's a match!"
 *   Forest green trust: verified badges and passed safety checks
 *   Sage         light background for safety and success notes
 *   Slate blue   light background for info banners and tips
 *   Taupe        borders; a slightly deeper taupe for secondary text, so small notes stay readable on cream
 *                (at least 4.5:1 on cream, cards and every tinted background)
 *   Cream / warm white / charcoal: background / cards / main text
 *   Red          only for warnings, blocks and destructive actions
 *
 * Also set by hand in app.json (it can't import this file): the Android icon background, which is `cream`.
 */

const palette = {
  terracotta: '#B4532A',
  apricot: '#F2A477',
  dustyRose: '#D98C7A',
  forest: '#2F5D46',
  sage: '#8FA98B',
  slate: '#6F8299',
  taupe: '#8A7B6E',
  deepTaupe: '#716458',
  cream: '#FBF6EF',
  warmWhite: '#FFFDF9',
  charcoal: '#2E2622',
  white: '#FFFFFF',
  red: '#B3261E',
} as const;

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A light tint: `amount` of the color mixed into warm white (0.15 = 15% color). */
function tint(hex: string, amount: number): string {
  const [r, g, b] = rgb(hex);
  const [br, bg, bb] = rgb(palette.warmWhite);
  const mix = (c: number, base: number) => Math.round(base + (c - base) * amount);
  return `#${[mix(r, br), mix(g, bg), mix(b, bb)].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** The color at the given opacity, e.g. for a label over a photo. */
function alpha(hex: string, opacity: number): string {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${opacity})`;
}

export const colors = {
  // Primary: buttons and actions.
  primary: palette.terracotta,
  primaryText: palette.white,
  /** Selected rows and photo placeholders: a whisper of terracotta. */
  primarySoft: tint(palette.terracotta, 0.12),

  // Accent: stars, % fit, highlights. Always paired with dark text.
  accent: palette.apricot,
  accentText: palette.charcoal,

  // Likes, hearts and the "It's a match!" moment.
  love: palette.dustyRose,

  // Trust: verified badges and passed safety checks.
  trust: palette.forest,
  trustSoft: tint(palette.forest, 0.1),

  // Safety and success notes (background), info banners and tips (background).
  successBg: tint(palette.sage, 0.25),
  infoBg: tint(palette.slate, 0.15),
  /** Icons on info backgrounds (e.g. the messaging lock). */
  info: palette.slate,

  // Neutrals.
  text: palette.charcoal,
  muted: palette.deepTaupe,
  border: tint(palette.taupe, 0.3),
  background: palette.cream,
  surface: palette.warmWhite,
  /** Labels on top of photos. */
  overlay: alpha(palette.warmWhite, 0.9),
  shadow: palette.charcoal,
  /** Placeholder when someone has no photo: a warm apricot-to-rose wash with two soft shapes, terracotta initials. */
  photoPlaceholder: tint(palette.apricot, 0.35),
  photoGradient: `linear-gradient(135deg, ${tint(palette.apricot, 0.35)} 0%, ${tint(palette.dustyRose, 0.35)} 100%)`,
  photoShapeWarm: tint(palette.apricot, 0.5),
  photoShapeRose: tint(palette.dustyRose, 0.45),
  /** No fill, e.g. text-only buttons. */
  clear: 'transparent',

  // Red: warnings, blocks and destructive actions only.
  danger: palette.red,
  dangerBg: tint(palette.red, 0.08),
} as const;
