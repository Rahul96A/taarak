import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type ProductInfo = {
  productId: string;
  formattedPrice: string;
  priceMicros: number;
  currencyCode: string;
  title: string;
};

export type PurchaseInfo = {
  productId: string;
  purchaseToken: string;
  /** "purchased" | "pending" | "unspecified" */
  state: string;
  obfuscatedAccountId: string;
  obfuscatedProfileId: string;
  orderId: string;
  acknowledged: boolean;
};

export type PurchaseResult = {
  /** "ok" | "canceled" | "already_owned" | "unavailable" | "error" */
  code: string;
  purchases: PurchaseInfo[];
  debugMessage: string;
};

export interface Spec extends TurboModule {
  getProduct(productId: string): Promise<ProductInfo>;
  purchase(productId: string, obfuscatedAccountId: string, obfuscatedProfileId: string): Promise<PurchaseResult>;
  queryPurchases(): Promise<PurchaseInfo[]>;
  consume(purchaseToken: string): Promise<boolean>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('TaarakBilling');
