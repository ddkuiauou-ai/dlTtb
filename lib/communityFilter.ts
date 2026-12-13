"use client";

import { useSyncExternalStore } from "react";

export type CommunitySelection = readonly string[] | null;

const STORAGE_KEY = "isshoo:communities:selected:v1";
const listeners = new Set<() => void>();
let selection: CommunitySelection = null;
let availableIds: readonly string[] | null = null;
let storageWriteFailed = false;

function normalizeSelection(value: unknown): CommunitySelection {
  if (!Array.isArray(value)) return null;
  const ids = new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0));
  const next = availableIds ? availableIds.filter(id => ids.has(id)) : [...ids];
  if (next.length === 0 || next.length === availableIds?.length) return null;
  return next;
}

function publish(next: CommunitySelection) {
  const previous = selection;
  if (next === previous) return;
  if (next && previous && next.length === previous.length && next.every((id, index) => id === previous[index])) return;
  selection = next;
  for (const listener of listeners) listener();
}

function readStoredSelection(): unknown {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return selection;
  }
  try {
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function restoreCommunitySelection(ids: readonly string[]) {
  if (typeof window === "undefined") return;
  availableIds = [...new Set(ids)];
  // A failed write must not undo the current filter on client navigation.
  publish(normalizeSelection(storageWriteFailed ? selection : readStoredSelection()));
}

export function setCommunitySelection(value: CommunitySelection) {
  if (typeof window === "undefined") return;
  const next = normalizeSelection(value);
  try {
    if (next === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    storageWriteFailed = false;
  } catch {
    storageWriteFailed = true;
  }
  publish(next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot() {
  return selection;
}

function getServerSnapshot() {
  return null;
}

export function useCommunitySelection(): CommunitySelection {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
