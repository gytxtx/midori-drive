import { alpha, createTheme, type Theme } from '@mui/material/styles';
import { createContext, useContext } from 'react';
import { type M3Scheme, m3 } from './m3';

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
    palette: {
      mode,
      primary: {
        main: c.primary,
        contrastText: c.onPrimary,
        light: c.primaryContainer,
        dark: c.primaryContainer,
      },
      secondary: {
        main: c.secondary,
        contrastText: c.onSecondary,
        light: c.secondaryContainer,
        dark: c.secondaryContainer,
      },
      error: {
        main: c.error,
        contrastText: c.onError,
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
      h4: { fontSize: '1.875rem', lineHeight: 1.24, fontWeight: 600, letterSpacing: '-0.015em' },
      h5: { fontSize: '1.375rem', lineHeight: 1.3, fontWeight: 600, letterSpacing: '-0.01em' },
      h6: { fontSize: '1.125rem', lineHeight: 1.35, fontWeight: 600 },
      subtitle1: { fontSize: '1rem', lineHeight: 1.5, fontWeight: 500 },
      subtitle2: { fontSize: '0.875rem', lineHeight: 1.43, fontWeight: 600 },
      body1: { fontSize: '0.9375rem', lineHeight: 1.55 },
      body2: { fontSize: '0.875rem', lineHeight: 1.45 },
      button: { fontSize: '0.875rem', lineHeight: 1.4, fontWeight: 500, textTransform: 'none' },
      caption: { fontSize: '0.75rem', lineHeight: 1.35 },
      overline: { fontSize: 11, lineHeight: '16px', letterSpacing: '0.5px', fontWeight: 600 },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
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
            borderBottom: `1px solid ${c.outlineVariant}`,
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
            borderRadius: 999,
            paddingInline: 18,
            minHeight: 38,
            '@media (pointer: coarse)': { minHeight: 44 },
            gap: 8,
            lineHeight: 1.25,
            [motionAllowed]: {
              transition: 'background-color 160ms ease, transform 140ms ease, border-color 160ms ease',
              '&:active': { transform: 'scale(0.98)' },
            },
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
            '&:hover': { boxShadow: 'none' },
          },
          outlined: { borderColor: c.outlineVariant },
          text: { paddingInline: 12 },
        },
      },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: {
            borderRadius: 24,
            backgroundImage: 'none',
            backgroundColor: c.surfaceContainerLow,
            border: `1px solid ${alpha(c.outlineVariant, 0.55)}`,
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
          paper: {
            borderRadius: 28,
            backgroundColor: c.surfaceContainerHigh,
            backgroundImage: 'none',
            border: `1px solid ${alpha(c.outlineVariant, 0.5)}`,
          },
          paperFullScreen: {
            borderRadius: 0,
            border: 'none',
          },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: {
            fontSize: '1.25rem',
            fontWeight: 600,
            padding: '22px 24px 10px',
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
            borderRadius: 14,
            '& .MuiOutlinedInput-notchedOutline': { borderColor: c.outlineVariant },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: c.outline },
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
          paper: {
            borderRadius: 18,
            border: `1px solid ${alpha(c.outlineVariant, 0.8)}`,
            backgroundColor: c.surfaceContainerHigh,
            backgroundImage: 'none',
            boxShadow: mode === 'dark' ? '0 12px 32px rgba(0,0,0,0.45)' : '0 10px 28px rgba(0,0,0,0.12)',
          },
          list: { padding: 6 },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            minHeight: 40,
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
          root: { minHeight: 44 },
          indicator: {
            height: 3,
            borderRadius: '3px 3px 0 0',
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            minHeight: 44,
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
