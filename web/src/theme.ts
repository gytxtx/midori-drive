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
      h4: { fontSize: 28, lineHeight: '36px', fontWeight: 600 },
      h5: { fontSize: 22, lineHeight: '28px', fontWeight: 600 },
      h6: { fontSize: 16, lineHeight: '24px', fontWeight: 600 },
      subtitle1: { fontSize: 16, lineHeight: '24px', fontWeight: 500 },
      subtitle2: { fontSize: 14, lineHeight: '20px', fontWeight: 500 },
      body1: { fontSize: 14, lineHeight: '20px' },
      body2: { fontSize: 13, lineHeight: '18px' },
      button: { fontSize: 14, lineHeight: '20px', fontWeight: 600, textTransform: 'none' },
      caption: { fontSize: 12, lineHeight: '16px' },
      overline: { fontSize: 11, lineHeight: '16px', letterSpacing: '0.5px' },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            backgroundColor: c.surface,
            color: c.onSurface,
            margin: 0,
          },
          '::selection': {
            backgroundColor: c.primaryContainer,
            color: c.onPrimaryContainer,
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
            backgroundColor: c.surface,
            backgroundImage: 'none',
            borderBottom: `1px solid ${c.outlineVariant}`,
            backdropFilter: 'saturate(1.2) blur(8px)',
          },
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: 20,
            paddingInline: 20,
            minHeight: 40,
          },
          contained: {
            boxShadow: 'none',
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            borderRadius: 20,
            '&:focus-visible': {
              outline: `2px solid ${c.primary}`,
              outlineOffset: 2,
            },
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
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: {
            fontSize: 22,
            fontWeight: 600,
            paddingBottom: 8,
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 8,
          },
        },
      },
      MuiTextField: {
        defaultProps: { size: 'small' },
      },
      MuiTableCell: {
        styleOverrides: {
          root: { borderColor: c.outlineVariant },
          head: {
            color: c.onSurfaceVariant,
            fontSize: 12,
            fontWeight: 600,
            letterSpacing: '0.3px',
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
            borderRadius: 12,
            border: `1px solid ${c.outlineVariant}`,
            backgroundColor: c.surfaceContainer,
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
            borderColor: c.outlineVariant,
            '&.Mui-selected': {
              backgroundColor: c.secondaryContainer,
              color: c.onSecondaryContainer,
            },
          },
        },
      },
    },
  });
}

export function buildTheme(mode: ColorMode): Theme {
  return buildThemeFromScheme(mode, m3[mode]);
}
