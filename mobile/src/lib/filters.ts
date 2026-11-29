import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import type { DeckFilters } from '@/lib/types';

// Filters are a personal preference, so they're kept on this device per account.
const keyFor = (userId: string) => `deck-filters:${userId}`;

let current: { userId: string | null; filters: DeckFilters } = { userId: null, filters: {} };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export async function loadFilters(userId: string): Promise<void> {
  if (current.userId === userId) return;
  let filters: DeckFilters = {};
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    if (raw) filters = JSON.parse(raw) as DeckFilters;
  } catch {
    // Unreadable saved filters: start fresh.
  }
  current = { userId, filters };
  emit();
}

export async function saveFilters(userId: string, filters: DeckFilters): Promise<void> {
  current = { userId, filters };
  emit();
  await AsyncStorage.setItem(keyFor(userId), JSON.stringify(filters)).catch(() => undefined);
}

/** Returns null until this user's saved filters have loaded. */
export function useFilters(userId: string | undefined): DeckFilters | null {
  const snapshot = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  return userId && snapshot.userId === userId ? snapshot.filters : null;
}

export function countFilters(f: DeckFilters): number {
  return [
    f.max_miles != null,
    f.min_rate != null || f.max_rate != null,
    !!f.days?.length || !!f.blocks?.length,
    !!f.badges?.length,
    !!f.fits_my_kids,
    !!f.age_groups?.length,
    !!f.no_pets,
  ].filter(Boolean).length;
}
