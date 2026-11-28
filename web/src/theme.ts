import { alpha, createTheme, type Theme } from '@mui/material/styles';
import { m3, type M3Scheme } from './m3';

export type ColorMode = 'light' | 'dark';

const FONT =
  'system-ui, -apple-system, "Segoe UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';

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
  root.style.setProperty('--md-app-bg', mode === 'dark' ? scheme.surfaceDim : scheme.surface);
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', scheme.surface);
}

function buildThemeFromScheme(mode: ColorMode, c: M3Scheme): Theme {
  return createTheme({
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
        default: c.surface,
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
    shape: { borderRadius: 12 },
    typography: {
      fontFamily: FONT,
      h4: { fontSize: '2rem', lineHeight: 1.25, fontWeight: 500 },
      h5: { fontSize: '1.5rem', lineHeight: 4 / 3, fontWeight: 500 },
      h6: { fontSize: '1.375rem', lineHeight: 14 / 11, fontWeight: 500 },
      subtitle1: { fontSize: '1rem', lineHeight: 1.5, fontWeight: 500 },
      subtitle2: { fontSize: '0.875rem', lineHeight: 10 / 7, fontWeight: 500 },
      body1: { fontSize: '1rem', lineHeight: 1.5 },
      body2: { fontSize: '0.875rem', lineHeight: 10 / 7 },
      button: { fontSize: '0.875rem', lineHeight: 10 / 7, fontWeight: 500, textTransform: 'none' },
      caption: { fontSize: '0.75rem', lineHeight: 4 / 3 },
      overline: { fontSize: 11, lineHeight: '16px', letterSpacing: '0.5px' },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            backgroundColor: mode === 'dark' ? c.surfaceDim : c.surface,
            color: c.onSurface,
            margin: 0,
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
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: 999,
            paddingInline: 20,
            minHeight: 40,
          },
          contained: {
            boxShadow: 'none',
            '&:hover': { boxShadow: 'none' },
          },
          outlined: { borderColor: c.outline },
          text: { paddingInline: 14 },
        },
      },
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: {
            borderRadius: 24,
            backgroundImage: 'none',
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            width: 44,
            height: 44,
            color: c.onSurfaceVariant,
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: 28,
            backgroundColor: c.surfaceContainerHigh,
            backgroundImage: 'none',
          },
          paperFullScreen: { borderRadius: 0 },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: {
            fontSize: '1.5rem',
            fontWeight: 500,
            padding: '24px 24px 12px',
            overflowWrap: 'anywhere',
          },
        },
      },
      MuiDialogActions: {
        styleOverrides: { root: { padding: '16px 24px 24px' } },
      },
      MuiDialogContent: {
        styleOverrides: {
          root: { padding: '8px 24px 16px' },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            '& .MuiOutlinedInput-notchedOutline': { borderColor: c.outline },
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
            borderRadius: 16,
            border: `1px solid ${c.outlineVariant}`,
            backgroundColor: c.surfaceContainerHigh,
            backgroundImage: 'none',
            boxShadow: '0 8px 28px rgba(0,0,0,.22)',
          },
          list: { padding: 6 },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            borderRadius: 10,
            minHeight: 44,
            gap: 8,
            '&.Mui-selected': {
              backgroundColor: c.secondaryContainer,
              color: c.onSecondaryContainer,
            },
            '&.Mui-selected:hover': { backgroundColor: c.secondaryContainer },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: { borderRadius: 8 },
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
          root: { borderRadius: 12 },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            minWidth: 48,
            minHeight: 44,
            borderColor: c.outline,
            color: c.onSurfaceVariant,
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
            borderRadius: 16,
            backgroundColor: c.primaryContainer,
            color: c.onPrimaryContainer,
            '&:hover': { backgroundColor: `color-mix(in srgb, ${c.onPrimaryContainer} 8%, ${c.primaryContainer})` },
          },
        },
      },
      MuiToggleButtonGroup: {
        styleOverrides: {
          root: {
            borderRadius: 24,
            '& .MuiToggleButtonGroup-firstButton': { borderStartEndRadius: 0, borderEndEndRadius: 0 },
            '& .MuiToggleButtonGroup-lastButton': { borderStartStartRadius: 0, borderEndStartRadius: 0 },
          },
          grouped: { borderRadius: 24 },
        },
      },
    },
  });
}

export function buildTheme(mode: ColorMode): Theme {
  return buildThemeFromScheme(mode, m3[mode]);
}
