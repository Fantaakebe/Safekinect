import { File } from 'expo-file-system';
import { useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase';

type Bucket = 'profile-photos' | 'certifications';

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

/** Uploads a local file into the user's own folder and returns its storage path. */
export async function uploadFile(bucket: Bucket, userId: string, uri: string, mimeType: string): Promise<string> {
  const ext = EXTENSIONS[mimeType];
  if (!ext) throw new Error('unsupported_type');
  const bytes = await new File(uri).bytes();
  const path = `${userId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType: mimeType, upsert: false });
  if (error) throw error;
  return path;
}

export async function removeFile(bucket: Bucket, path: string): Promise<void> {
  await supabase.storage.from(bucket).remove([path]);
}

// Photos are private: they're shown through signed URLs that expire after an hour.
const SIGNED_URL_TTL_SECONDS = 3600;
const cache = new Map<string, { url: string; expiresAt: number }>();

export async function signedPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const result: Record<string, string> = {};
  const missing: string[] = [];
  for (const path of new Set(paths)) {
    const hit = cache.get(path);
    if (hit && hit.expiresAt > now) result[path] = hit.url;
    else missing.push(path);
  }
  if (missing.length > 0) {
    const { data } = await supabase.storage.from('profile-photos').createSignedUrls(missing, SIGNED_URL_TTL_SECONDS);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) {
        result[item.path] = item.signedUrl;
        cache.set(item.path, { url: item.signedUrl, expiresAt: now + (SIGNED_URL_TTL_SECONDS - 300) * 1000 });
      }
    }
  }
  return result;
}

export function usePhotoUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!path) return;
    signedPhotoUrls([path])
      .then((urls) => active && setUrl(urls[path] ?? null))
      .catch(() => active && setUrl(null));
    return () => {
      active = false;
    };
  }, [path]);
  return path ? url : null;
}
