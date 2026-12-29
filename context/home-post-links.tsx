"use client";

import { createContext, useContext, type PropsWithChildren } from "react";

// Guest and free accounts share the public navigation contract.
const PreferOriginal = createContext(false);
const Published = createContext<Readonly<Record<string,string>>>({});
const Preview = createContext(false);

// Public discovery always opens either the published feature or its source.
// Keep subscriber readers outside this navigation policy.
export function DiscoveryLinks({ children, issues = {}, preview = false }: PropsWithChildren<{
  issues?: Record<string,string>; preview?: boolean;
}>) {
  return <PreferOriginal value={true}><Published value={issues}>
    <Preview value={preview}>{children}</Preview>
  </Published></PreferOriginal>;
}

export function usePublishedIssues() {
  return useContext(Published);
}

export function useDiscoveryPreview() {
  return useContext(Preview);
}

export function usePublishedIssue(id:string) {
  const mapping = useContext(Published);
  return Object.hasOwn(mapping,id) ? mapping[id] : undefined;
}

export function rememberIssueVisit(href: string) {
  try { sessionStorage.setItem("mobom:issue-from", href); }
  catch { /* Browser navigation remains available when storage is disabled. */ }
}

export function HomePostLinks({ children }: PropsWithChildren) {
  return <PreferOriginal value={true}>{children}</PreferOriginal>;
}

export function usePreferOriginal() {
  return useContext(PreferOriginal);
}
