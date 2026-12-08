import { api } from '../api/client';
import { NativeFiles } from '../platform/native';

export const pdfFileName = (kundaliId: string, lang: 'en' | 'hi'): string => `kundali-${kundaliId}-${lang}.pdf`;

/**
 * Downloads the report into app-private storage. Partial files are discarded by the native side,
 * so an interrupted download leaves nothing behind and simply retries (free: the unlock is on the server).
 */
export async function downloadReport(kundaliId: string, lang: 'en' | 'hi', force = false): Promise<string> {
  const name = pdfFileName(kundaliId, lang);
  if (!force) {
    const cached = await NativeFiles.cachedPath(name);
    if (cached) return cached;
  }
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const auth = await api.authorization();
      const r = await NativeFiles.download(api.pdfUrl(kundaliId, lang), auth, name);
      return r.path;
    } catch (e) {
      lastError = e;
      // An expired access token surfaces as HTTP 401: refresh once and retry.
      if (String((e as Error).message ?? '').includes('401')) await api.refresh();
      else break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('download_failed');
}

export async function saveReport(path: string, displayName: string): Promise<string> {
  return NativeFiles.saveToDownloads(path, displayName);
}

export async function shareReport(path: string, title: string): Promise<boolean> {
  return NativeFiles.share(path, title);
}

export async function openReport(path: string): Promise<boolean> {
  return NativeFiles.open(path);
}
