'use client';

import { createContext, useContext } from 'react';
import { useVerifiedProfile } from '@/app/phase2-ui';

export type RadiologyLocale = 'fr' | 'ar';

export function tx(locale: RadiologyLocale, french: string, arabic: string) {
  return locale === 'ar' ? arabic : french;
}

export type RadiologyWorkspace = ReturnType<typeof useVerifiedProfile> & {
  locale: RadiologyLocale;
  setLocale: (locale: RadiologyLocale) => void;
};

export const RadiologyWorkspaceContext = createContext<RadiologyWorkspace | null>(null);

export function useRadiologyWorkspace() {
  const workspace = useContext(RadiologyWorkspaceContext);
  if (!workspace) throw new Error('Radiology workspace context is not available.');
  return workspace;
}
