import Billing from '../../specs/NativeTaarakBilling';
import Files from '../../specs/NativeTaarakFiles';
import Platform from '../../specs/NativeTaarakPlatform';
import type { AppConfig } from '../../specs/NativeTaarakPlatform';

export { Billing as NativeBilling, Files as NativeFiles, Platform as NativePlatform };

let cached: AppConfig | null = null;
export function appConfig(): AppConfig {
  if (!cached) cached = Platform.getConfig();
  return cached;
}
