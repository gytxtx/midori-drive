import { dark, light } from '../../theme.generated.json';

export type M3Scheme = typeof light;

export const m3 = { light, dark } satisfies Record<'light' | 'dark', M3Scheme>;
