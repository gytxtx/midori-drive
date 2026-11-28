import { useEffect, useMemo, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { applyScheme, buildTheme, type ColorMode } from './theme';
import { SessionProvider } from './session';
import Layout from './components/Layout';
import BrowsePage from './pages/BrowsePage';
import AdminPage from './pages/AdminPage';

function initialMode(): ColorMode {
  const stored = localStorage.getItem('md-mode');
  return stored === 'light' ? 'light' : 'dark';
}

export default function App() {
  const [mode, setMode] = useState<ColorMode>(initialMode);
  const theme = useMemo(() => buildTheme(mode), [mode]);

  applyScheme(mode);

  useEffect(() => {
    applyScheme(mode);
    localStorage.setItem('md-mode', mode);
  }, [mode]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BrowserRouter>
        <SessionProvider>
          <Routes>
            <Route
              element={
                <Layout
                  mode={mode}
                  onToggleMode={() => setMode((current) => (current === 'dark' ? 'light' : 'dark'))}
                />
              }
            >
              <Route path="/" element={<BrowsePage />} />
              <Route path="/browse/*" element={<BrowsePage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </SessionProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}
