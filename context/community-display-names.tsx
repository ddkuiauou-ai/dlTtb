'use client';

import { createContext, useContext, type ReactNode } from 'react';

type CommunityShortNames = Readonly<Record<string, string>>;

const CommunityShortNamesContext = createContext<CommunityShortNames | null>(null);

export function CommunityDisplayNamesProvider({ children, shortNames }: {
  children: ReactNode;
  shortNames: CommunityShortNames;
}) {
  return (
    <CommunityShortNamesContext.Provider value={shortNames}>
      {children}
    </CommunityShortNamesContext.Provider>
  );
}

export function useCommunityShortName(id: string): string | undefined {
  const shortNames = useContext(CommunityShortNamesContext);
  return shortNames && Object.hasOwn(shortNames, id) ? shortNames[id] : undefined;
}
