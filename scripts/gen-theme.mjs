// Generates the Material 3 role values used in web/src/m3.ts.
// Run: npm run gen:theme
//
// Keep @material/material-color-utilities pinned to 0.3.0: the published 0.4.0
// build imports `./dynamic_color` without a `.js` extension, so Node's ESM
// loader cannot resolve the package (bundlers hide the bug).

import { writeFileSync } from 'node:fs';
import { argbFromHex, hexFromArgb, themeFromSourceColor } from '@material/material-color-utilities';

const SEED = '#3daa6a';
const theme = themeFromSourceColor(argbFromHex(SEED));

const roleKeys = [
  'primary',
  'onPrimary',
  'primaryContainer',
  'onPrimaryContainer',
  'secondary',
  'onSecondary',
  'secondaryContainer',
  'onSecondaryContainer',
  'tertiary',
  'onTertiary',
  'tertiaryContainer',
  'onTertiaryContainer',
  'error',
  'onError',
  'errorContainer',
  'onErrorContainer',
  'background',
  'onBackground',
  'surface',
  'onSurface',
  'surfaceVariant',
  'onSurfaceVariant',
  'surfaceDim',
  'surfaceBright',
  'surfaceContainerLowest',
  'surfaceContainerLow',
  'surfaceContainer',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'outline',
  'outlineVariant',
  'scrim',
  'shadow',
  'inverseSurface',
  'inverseOnSurface',
  'inversePrimary',
];

function pick(scheme) {
  const json = scheme.toJSON();
  const out = {};
  for (const key of roleKeys) {
    const argb = json[key];
    if (typeof argb === 'number') out[key] = hexFromArgb(argb);
  }
  return out;
}

// Surface container roles are not exported by material-color-utilities 0.3.0;
// derive them from the neutral palette per the M3 tone assignments.
function surfaces(neutral, tones) {
  return {
    surfaceDim: hexFromArgb(neutral.tone(tones.dim)),
    surfaceBright: hexFromArgb(neutral.tone(tones.bright)),
    surfaceContainerLowest: hexFromArgb(neutral.tone(tones.lowest)),
    surfaceContainerLow: hexFromArgb(neutral.tone(tones.low)),
    surfaceContainer: hexFromArgb(neutral.tone(tones.container)),
    surfaceContainerHigh: hexFromArgb(neutral.tone(tones.high)),
    surfaceContainerHighest: hexFromArgb(neutral.tone(tones.highest)),
  };
}

const result = {
  seed: SEED,
  light: {
    ...pick(theme.schemes.light),
    ...surfaces(theme.palettes.neutral, {
      dim: 87,
      bright: 98,
      lowest: 100,
      low: 96,
      container: 94,
      high: 92,
      highest: 90,
    }),
    surfaceTint: hexFromArgb(theme.palettes.primary.tone(40)),
  },
  dark: {
    ...pick(theme.schemes.dark),
    ...surfaces(theme.palettes.neutral, {
      dim: 6,
      bright: 24,
      lowest: 4,
      low: 10,
      container: 12,
      high: 17,
      highest: 22,
    }),
    surfaceTint: hexFromArgb(theme.palettes.primary.tone(80)),
  },
};

writeFileSync(new URL('../theme.generated.json', import.meta.url), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
