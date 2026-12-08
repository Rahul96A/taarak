import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type AppConfig = {
  apiBaseUrl: string;
  /** "play" | "fake" (local QA only) */
  billingMode: string;
  googleWebClientId: string;
  devLogin: boolean;
  versionName: string;
  buildType: string;
};

export interface Spec extends TurboModule {
  getConfig(): AppConfig;
  getPref(key: string): Promise<string>;
  setPref(key: string, value: string): Promise<void>;
  /** Values encrypted with an Android Keystore key (AES-GCM). "" when absent. */
  secureGet(key: string): Promise<string>;
  secureSet(key: string, value: string): Promise<void>;
  secureDelete(key: string): Promise<void>;
  /** Credential Manager "Sign in with Google"; resolves with a Google ID token. */
  googleSignIn(webClientId: string): Promise<string>;
  googleSignOut(): Promise<void>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('TaarakPlatform');
