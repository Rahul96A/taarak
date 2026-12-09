import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const csv = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  /** postgres://... in production. "pglite:<dir>" or "pglite:memory" for local dev/tests. */
  DATABASE_URL: z.string().min(1),

  /** HS256 secret for access tokens (>= 32 bytes, base64 or raw). */
  JWT_SECRET: z.string().min(32),
  /** 32-byte key, base64. Encrypts purchase tokens and chat messages at rest. */
  DATA_ENCRYPTION_KEY: z.string().min(40),
  /** Secret used to derive Play obfuscatedAccountId from the user id. */
  ACCOUNT_ID_HMAC_SECRET: z.string().min(32),

  GOOGLE_OAUTH_CLIENT_IDS: csv,
  DEV_LOGIN_ENABLED: bool.default(false),
  /** Public demo servers: POST /v1/auth/demo creates a fresh random account per tester. Refused in production. */
  DEMO_LOGIN_ENABLED: bool.default(false),
  MODERATOR_EMAILS: csv,

  PLAY_PACKAGE_NAME: z.string().default('app.taarak.kundali'),
  PLAY_PRODUCT_ID: z.string().default('kundali_pdf_export'),
  /** "google" calls the Play Developer API; "fake" is an in-memory Play used by tests and local QA only. */
  PLAY_MODE: z.enum(['google', 'fake']).default('google'),
  /** Path to the service-account JSON. Leave empty on Cloud Run to use the attached service account; on Azure, mount the key as a secret file. */
  PLAY_SERVICE_ACCOUNT_KEY_FILE: z.string().optional(),
  /** Secret. The same JSON key, base64-encoded, for hosts that pass secrets as environment variables (Azure). */
  PLAY_SERVICE_ACCOUNT_KEY_B64: z.string().optional(),
  AUTO_REFUND_DUPLICATES: bool.default(true),

  /** Audience and service account expected on Pub/Sub push (RTDN) and Cloud Scheduler OIDC tokens. */
  PUSH_AUDIENCE: z.string().default(''),
  PUSH_SERVICE_ACCOUNT_EMAIL: z.string().default(''),

  STORAGE_MODE: z.enum(['local', 'gcs', 'azure']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./.data/reports'),
  GCS_BUCKET: z.string().optional(),
  /** Secret. Connection string of the storage account that holds the private reports container. */
  AZURE_STORAGE_CONNECTION_STRING: z.string().optional(),
  AZURE_STORAGE_CONTAINER: z.string().default('reports'),

  PUBLIC_BASE_URL: z.string().default('http://localhost:8080'),
  /** Shown on the public account-deletion page for deletion requests made without the app. */
  PRIVACY_CONTACT_EMAIL: z.string().email().optional(),
  /** Public privacy policy page, linked from the account-deletion page. */
  PRIVACY_POLICY_URL: z.string().url().default('https://rahul96a.github.io/taarak/privacy/'),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    // Print only the names of the bad variables, never their values.
    const names = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid configuration: ${names}`);
  }
  const cfg = parsed.data;
  if (cfg.NODE_ENV === 'production') {
    if (cfg.DEV_LOGIN_ENABLED) throw new Error('DEV_LOGIN_ENABLED must be false in production');
    if (cfg.DEMO_LOGIN_ENABLED) throw new Error('DEMO_LOGIN_ENABLED must be false in production');
    if (cfg.PLAY_MODE !== 'google') throw new Error('PLAY_MODE must be "google" in production');
    if (cfg.DATABASE_URL.startsWith('pglite:')) throw new Error('Use PostgreSQL in production');
    if (cfg.STORAGE_MODE === 'local') throw new Error('STORAGE_MODE must be "gcs" or "azure" in production');
    if (!cfg.PUSH_AUDIENCE || !cfg.PUSH_SERVICE_ACCOUNT_EMAIL) {
      throw new Error('PUSH_AUDIENCE and PUSH_SERVICE_ACCOUNT_EMAIL are required in production');
    }
    if (cfg.GOOGLE_OAUTH_CLIENT_IDS.length === 0) throw new Error('GOOGLE_OAUTH_CLIENT_IDS is required');
  }
  if (Buffer.from(cfg.DATA_ENCRYPTION_KEY, 'base64').length !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  }
  if (cfg.PLAY_SERVICE_ACCOUNT_KEY_B64) playServiceAccountKey(cfg);
  return cfg;
}

/** Decodes PLAY_SERVICE_ACCOUNT_KEY_B64. Errors name the variable, never its contents. */
export function playServiceAccountKey(cfg: Config): { client_email: string; private_key: string } | undefined {
  if (!cfg.PLAY_SERVICE_ACCOUNT_KEY_B64) return undefined;
  try {
    const key = JSON.parse(Buffer.from(cfg.PLAY_SERVICE_ACCOUNT_KEY_B64, 'base64').toString('utf8')) as Record<string, unknown>;
    if (typeof key.client_email !== 'string' || typeof key.private_key !== 'string') throw new Error();
    return { client_email: key.client_email, private_key: key.private_key };
  } catch {
    throw new Error('PLAY_SERVICE_ACCOUNT_KEY_B64 is not a base64-encoded service-account JSON key');
  }
}
