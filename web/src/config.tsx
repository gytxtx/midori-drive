import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';

export interface SiteConfig {
  siteName: string;
  adminUsername: string;
  maxUploadBytes: number;
  partSize: number;
}

const defaults: SiteConfig = {
  siteName: '小绿网盘',
  adminUsername: 'admin',
  maxUploadBytes: 25 * 1024 * 1024 * 10_000,
  partSize: 25 * 1024 * 1024,
};

const ConfigContext = createContext<SiteConfig>(defaults);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<SiteConfig>(defaults);

  useEffect(() => {
    let cancelled = false;
    api<Partial<SiteConfig>>('/api/config')
      .then((value) => {
        if (!cancelled) setConfig((current) => ({ ...current, ...value }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.title = config.siteName;
  }, [config.siteName]);

  const value = useMemo(() => config, [config]);
  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}

export function useConfig(): SiteConfig {
  return useContext(ConfigContext);
}
