import { alpha, createTheme, type Theme } from '@mui/material/styles';
import { createContext, useContext } from 'react';
import { type M3Scheme, m3 } from './m3';

declare module '@mui/material/Button' {
  interface ButtonPropsVariantOverrides {
    tonal: true;
  }
}

export type ColorMode = 'light' | 'dark';
export type ThemePreference = 'light' | 'dark' | 'system';

export interface ThemeModeContextValue {
  preference: ThemePreference;
  mode: ColorMode;
  setPreference: (next: ThemePreference) => void;
}

export const ThemeModeContext = createContext<ThemeModeContextValue>({
  preference: 'system',
  mode: 'light',
  setPreference: () => undefined,
});

export function useThemeMode(): ThemeModeContextValue {
  return useContext(ThemeModeContext);
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem('md-mode');
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    /* storage unavailable */
  }
  return 'system';
}

export function resolveColorMode(preference: ThemePreference, systemDark: boolean): ColorMode {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemDark ? 'dark' : 'light';
}

const FONT = 'system-ui, -apple-system, "Segoe UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';

export const motionAllowed = '@media (prefers-reduced-motion: no-preference)';

export const mdMotion = {
  duration: {
    short1: 50,
    short2: 100,
    short3: 150,
    short4: 200,
    medium1: 250,
    medium2: 300,
    medium3: 350,
    medium4: 400,
    long1: 450,
    long2: 500,
    long3: 550,
    long4: 600,
  },
  easing: {
    standard: 'cubic-bezier(0.2, 0, 0, 1)',
    emphasized: 'cubic-bezier(0.2, 0, 0, 1)',
    standardDecelerate: 'cubic-bezier(0, 0, 0, 1)',
    standardAccelerate: 'cubic-bezier(0.3, 0, 1, 1)',
    emphasizedDecelerate: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
    emphasizedAccelerate: 'cubic-bezier(0.3, 0, 0.8, 0.15)',
  },
} as const;

export const mdFadeTransition = {
  timeout: { enter: mdMotion.duration.medium2, exit: mdMotion.duration.short4 },
  easing: { enter: mdMotion.easing.emphasizedDecelerate, exit: mdMotion.easing.emphasizedAccelerate },
} as const;

const mdMotionCssVars = Object.fromEntries([
  ...Object.entries(mdMotion.duration).map(([name, value]) => [`--md-sys-motion-duration-${name}`, `${value}ms`]),
  ...Object.entries(mdMotion.easing).map(([name, value]) => [`--md-sys-motion-easing-${kebab(name)}`, value]),
]);

export const mdSafeArea = {
  top: 'env(safe-area-inset-top, 0px)',
  right: 'env(safe-area-inset-right, 0px)',
  bottom: 'env(safe-area-inset-bottom, 0px)',
  left: 'env(safe-area-inset-left, 0px)',
} as const;

export const mdMobileNavOffset = `calc(88px + ${mdSafeArea.bottom})`;
export const mdPageBottomOffset = `calc(88px + ${mdSafeArea.bottom})`;

/** CSS lengths for use in sx, where numeric radii are scaled by theme.shape.borderRadius. */
export const mdRadius = {
  panel: '28px',
  card: '24px',
  tile: '22px',
  control: '14px',
  badge: '12px',
  pill: '999px',
} as const;

/**
 * M3 surface elevation hierarchy (Levels 0–4):
 * - Level 0 (canvas): `--md-app-bg` (`surface` in light, `surfaceContainerLowest` in dark)
 * - Level 1 (workspace pane / section card): `surfaceContainerLow`
 * - Level 2 (nested card / tile / bar / drawer): `surfaceContainer`
 * - Level 3 (dialog / menu / floating dock / interactive well): `surfaceContainerHigh`
 * - Level 4 (highest emphasis header / active search / code block): `surfaceContainerHighest`
 */
export const mdSurface = {
  canvas: 'var(--md-app-bg)',
  pane: 'var(--md-sys-color-surface-container-low)',
  card: 'var(--md-sys-color-surface-container)',
  elevated: 'var(--md-sys-color-surface-container-high)',
  highest: 'var(--md-sys-color-surface-container-highest)',
} as const;

/** Page z-index layers to prevent overlap between sticky bars, floating docks, drawers, and modals. */
export const mdLayer = {
  selectionBar: 20,
  dragOverlay: 28,
  topBar: 30,
  bottomNav: 40,
  uploadDock: 50,
  skipLink: 60,
} as const;

function kebab(value: string): string {
  return value.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
}

export function applyScheme(mode: ColorMode): void {
  const scheme = m3[mode];
  const root = document.documentElement;
  root.dataset.theme = mode;
  for (const [key, value] of Object.entries(scheme)) {
    root.style.setProperty(`--md-sys-color-${kebab(key)}`, value);
  }
  root.style.setProperty('--md-app-bg', mode === 'dark' ? scheme.surfaceContainerLowest : scheme.surface);
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', mode === 'dark' ? scheme.surfaceContainerLowest : scheme.surface);
}

function buildThemeFromScheme(mode: ColorMode, c: M3Scheme): Theme {
  return createTheme({
    motion: { reducedMotion: 'system' },
    transitions: {
      duration: {
        shortest: mdMotion.duration.short2,
        shorter: mdMotion.duration.short3,
        short: mdMotion.duration.short4,
        standard: mdMotion.duration.medium2,
        complex: mdMotion.duration.medium4,
        enteringScreen: mdMotion.duration.medium2,
        leavingScreen: mdMotion.duration.short4,
      },
      easing: {
        easeInOut: mdMotion.easing.standard,
        easeOut: mdMotion.easing.emphasizedDecelerate,
        easeIn: mdMotion.easing.emphasizedAccelerate,
        sharp: mdMotion.easing.emphasizedAccelerate,
      },
    },
    palette: {
      mode,
      primary: {
        main: c.primary,
        contrastText: c.onPrimary,
        light: c.primaryContainer,
        dark: c.primary,
      },
      secondary: {
        main: c.secondary,
        contrastText: c.onSecondary,
        light: c.secondaryContainer,
        dark: c.secondary,
      },
      error: {
        main: c.error,
        contrastText: c.onError,
        dark: c.error,
      },
      background: {
        default: mode === 'dark' ? c.surfaceContainerLowest : c.surface,
        paper: c.surfaceContainer,
      },
      text: {
        primary: c.onSurface,
        secondary: c.onSurfaceVariant,
        disabled: alpha(c.onSurface, 0.38),
      },
      divider: c.outlineVariant,
      action: {
        hover: alpha(c.onSurface, 0.08),
        selected: alpha(c.primary, 0.12),
        disabled: alpha(c.onSurface, 0.38),
        disabledBackground: alpha(c.onSurface, 0.12),
      },
    },
    shape: { borderRadius: 14 },
    typography: {
      fontFamily: FONT,
      h4: { fontSize: '2rem', lineHeight: 1.25, fontWeight: 400, letterSpacing: 0 },
      h5: { fontSize: '1.5rem', lineHeight: 4 / 3, fontWeight: 400, letterSpacing: 0 },
      h6: { fontSize: '1.375rem', lineHeight: 14 / 11, fontWeight: 400, letterSpacing: 0 },
      subtitle1: { fontSize: '1rem', lineHeight: 1.5, fontWeight: 500, letterSpacing: '0.15px' },
      subtitle2: { fontSize: '0.875rem', lineHeight: 10 / 7, fontWeight: 500, letterSpacing: '0.1px' },
      body1: { fontSize: '1rem', lineHeight: 1.5, letterSpacing: '0.5px' },
      body2: { fontSize: '0.875rem', lineHeight: 10 / 7, letterSpacing: '0.25px' },
      button: { fontSize: '0.875rem', lineHeight: 10 / 7, fontWeight: 500, letterSpacing: '0.1px', textTransform: 'none' },
      caption: { fontSize: '0.75rem', lineHeight: 4 / 3, letterSpacing: '0.4px' },
      overline: { fontSize: '0.6875rem', lineHeight: 16 / 11, letterSpacing: '0.5px', fontWeight: 500 },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          ':root': mdMotionCssVars,
          body: {
            backgroundColor: mode === 'dark' ? c.surfaceContainerLowest : c.surface,
            color: c.onSurface,
            margin: 0,
            fontFeatureSettings: '"cv02", "cv03", "cv04", "cv11"',
          },
          '::selection': {
            backgroundColor: c.primaryContainer,
            color: c.onPrimaryContainer,
          },
          'a:focus-visible, .MuiButtonBase-root.Mui-focusVisible': {
            outline: `2px solid ${c.primary}`,
            outlineOffset: -2,
          },
        },
      },
      MuiPaper: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: {
            backgroundImage: 'none',
          },
        },
      },
      MuiAppBar: {
        defaultProps: { elevation: 0, color: 'transparent' },
        styleOverrides: {
          root: {
            backgroundColor: c.surfaceContainerLow,
            backgroundImage: 'none',
          },
        },
      },
      MuiSvgIcon: {
        styleOverrides: {
          root: {
            display: 'block',
            flexShrink: 0,
          },
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: mdRadius.pill,
            paddingInline: 20,
            minHeight: 40,
            '@media (pointer: coarse)': { minHeight: 44 },
            gap: 8,
            [motionAllowed]: {
              transition:
                'background-color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard), transform var(--md-sys-motion-duration-short2) var(--md-sys-motion-easing-standard), border-color var(--md-sys-motion-duration-short3) var(--md-sys-motion-easing-standard)',
              '&:active': { transform: 'scale(0.98)' },
            },
            variants: [
              {
                props: { variant: 'tonal' },
                style: {
                  backgroundColor: c.secondaryContainer,
                  color: c.onSecondaryContainer,
                  '&:hover': {
                    backgroundColor: `color-mix(in srgb, ${c.onSecondaryContainer} 8%, ${c.secondaryContainer})`,
                  },
                  '&.Mui-disabled': { backgroundColor: alpha(c.onSurface, 0.12) },
                },
              },
            ],
          },
          sizeSmall: {
            minHeight: 32,
            '@media (pointer: coarse)': { minHeight: 44 },
            paddingInline: 12,
            gap: 6,
            fontSize: '0.8125rem',
          },
          startIcon: {
            margin: 0,
            display: 'inline-flex',
            alignItems: 'center',
          },
          endIcon: {
            margin: 0,
            display: 'inline-flex',
            alignItems: 'center',
          },
          contained: {
            boxShadow: 'none',
            '&:hover': {
              boxShadow: 'none',
              backgroundColor: 'color-mix(in srgb, currentColor 8%, var(--variant-containedBg))',
            },
            '&.Mui-focusVisible': { outlineColor: 'currentColor' },
          },
          outlined: { borderColor: c.outline },
          text: { paddingInline: 12 },
        },
      },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: {
            borderRadius: mdRadius.card,
            backgroundImage: 'none',
            backgroundColor: c.surfaceContainerLow,
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            width: 40,
            height: 40,
            '@media (pointer: coarse)': { width: 44, height: 44 },
            color: c.onSurfaceVariant,
          },
          sizeSmall: {
            width: 34,
            height: 34,
            '@media (pointer: coarse)': { width: 44, height: 44 },
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: ({ theme }) => ({
            borderRadius: mdRadius.panel,
            backgroundColor: c.surfaceContainerHigh,
            backgroundImage: 'none',
            boxShadow: theme.shadows[8],
          }),
          paperFullScreen: {
            borderRadius: 0,
            boxShadow: 'none',
          },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: {
            fontSize: '1.5rem',
            lineHeight: 4 / 3,
            fontWeight: 400,
            padding: '24px 24px 12px',
            overflowWrap: 'anywhere',
          },
        },
      },
      MuiDialogActions: {
        styleOverrides: { root: { padding: '14px 24px 22px', gap: 8 } },
      },
      MuiDialogContent: {
        styleOverrides: {
          root: { padding: '8px 24px 16px' },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: mdRadius.control,
            '&:not(.Mui-focused):not(.Mui-error):not(.Mui-disabled) .MuiOutlinedInput-notchedOutline': { borderColor: c.outline },
            '&:hover:not(.Mui-focused):not(.Mui-error):not(.Mui-disabled) .MuiOutlinedInput-notchedOutline': { borderColor: c.onSurface },
          },
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            backgroundColor: c.inverseSurface,
            color: c.inverseOnSurface,
            borderRadius: 8,
            fontSize: 12,
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: ({ theme }) => ({
            borderRadius: mdRadius.badge,
            backgroundColor: c.surfaceContainerHigh,
            backgroundImage: 'none',
            boxShadow: theme.shadows[8],
          }),
          list: { padding: 6 },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            minHeight: 44,
            gap: 10,
            fontSize: '0.875rem',
            lineHeight: 1.25,
            '& .MuiListItemIcon-root': {
              minWidth: 'auto',
              color: 'inherit',
              display: 'inline-flex',
              alignItems: 'center',
            },
            '&.Mui-selected': {
              backgroundColor: c.secondaryContainer,
              color: c.onSecondaryContainer,
            },
            '&.Mui-selected:hover': {
              backgroundColor: `color-mix(in srgb, ${c.onSecondaryContainer} 8%, ${c.secondaryContainer})`,
            },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            borderRadius: 999,
            fontWeight: 500,
          },
          label: {
            lineHeight: 1.2,
          },
          filled: {
            '&.MuiChip-colorDefault': {
              backgroundColor: c.surfaceContainerHigh,
              color: c.onSurfaceVariant,
            },
            '&.MuiChip-colorPrimary': {
              backgroundColor: c.primaryContainer,
              color: c.onPrimaryContainer,
            },
            '&.MuiChip-colorSecondary': {
              backgroundColor: c.secondaryContainer,
              color: c.onSecondaryContainer,
            },
            '&.MuiChip-colorError': {
              backgroundColor: c.errorContainer,
              color: c.onErrorContainer,
            },
          },
          outlined: {
            borderColor: c.outlineVariant,
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: { minHeight: 48 },
          indicator: {
            height: 3,
            borderRadius: '3px 3px 0 0',
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            minHeight: 48,
            minWidth: 'auto',
            gap: 8,
            lineHeight: 1.25,
            textTransform: 'none',
            fontWeight: 500,
            fontSize: '0.875rem',
            borderRadius: '12px 12px 0 0',
            '& .MuiTab-iconWrapper': {
              margin: 0,
            },
          },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          head: {
            fontWeight: 600,
            color: c.onSurfaceVariant,
            fontSize: '0.75rem',
            borderBottomColor: c.outlineVariant,
          },
          body: {
            borderBottomColor: alpha(c.outlineVariant, 0.55),
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: 999, height: 6, backgroundColor: alpha(c.primary, 0.16) },
          bar: { borderRadius: 999 },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: {
            borderRadius: 16,
            alignItems: 'center',
          },
          icon: {
            padding: 0,
            marginRight: 12,
            alignSelf: 'center',
          },
          message: {
            padding: '4px 0',
          },
          action: {
            paddingTop: 0,
            marginRight: 0,
            alignItems: 'center',
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            minWidth: 44,
            minHeight: 38,
            gap: 6,
            lineHeight: 1.25,
            borderRadius: mdRadius.pill,
            borderColor: c.outlineVariant,
            color: c.onSurfaceVariant,
            textTransform: 'none',
            '@media (pointer: coarse)': {
              minHeight: 44,
            },
            '&.Mui-selected': {
              backgroundColor: c.secondaryContainer,
              color: c.onSecondaryContainer,
              '&:hover': {
                backgroundColor: `color-mix(in srgb, ${c.onSecondaryContainer} 8%, ${c.secondaryContainer})`,
              },
            },
          },
        },
      },
      MuiFab: {
        styleOverrides: {
          root: {
            borderRadius: 18,
            backgroundColor: c.primaryContainer,
            color: c.onPrimaryContainer,
            '&:hover': { backgroundColor: `color-mix(in srgb, ${c.onPrimaryContainer} 8%, ${c.primaryContainer})` },
          },
        },
      },
      MuiToggleButtonGroup: {
        styleOverrides: {
          grouped: { backgroundClip: 'padding-box' },
        },
      },
    },
  });
}

export function buildTheme(mode: ColorMode): Theme {
  return buildThemeFromScheme(mode, m3[mode]);
}
