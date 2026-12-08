import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type DownloadResult = { path: string; bytes: number };

export interface Spec extends TurboModule {
  /** Streams url to app-private storage via a .part file; rejects (and removes the partial file) on any failure. */
  download(url: string, authorization: string, fileName: string): Promise<DownloadResult>;
  /** Returns the private path of a completed download, or "" if none. */
  cachedPath(fileName: string): Promise<string>;
  /** Copies a private file to the public Downloads collection (Android 10+); returns a content URI. */
  saveToDownloads(path: string, displayName: string): Promise<string>;
  share(path: string, title: string): Promise<boolean>;
  open(path: string): Promise<boolean>;
  deleteAll(): Promise<void>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('TaarakFiles');
