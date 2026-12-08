import type { FastifyServerOptions } from 'fastify';
import type { Config } from './config.js';

/**
 * Logging policy: requests are logged by method, route pattern and status only.
 * Bodies, query strings, headers and errors carrying user input are never logged,
 * so birth details, chat text, purchase tokens and credentials cannot reach logs.
 */
export const REDACT_PATHS = [
  'req.headers',
  'req.body',
  'req.query',
  'body',
  'headers',
  'authorization',
  'purchaseToken',
  'idToken',
  'refreshToken',
  'token',
  '*.purchaseToken',
  '*.idToken',
  '*.refreshToken',
  '*.token',
  '*.body',
  '*.birthDate',
  '*.birthTime',
  '*.name',
  '*.email',
  '*.privateKey',
  '*.private_key',
];

export function stripQuery(url: string): string {
  const i = url.indexOf('?');
  return i === -1 ? url : url.slice(0, i);
}

export function loggerOptions(cfg: Config): FastifyServerOptions['logger'] {
  return {
    level: cfg.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    serializers: {
      req(req: { method?: string; url?: string; routeOptions?: { url?: string }; id?: string }) {
        return {
          id: req.id,
          method: req.method,
          route: req.routeOptions?.url ?? stripQuery(req.url ?? ''),
        };
      },
      res(res: { statusCode?: number }) {
        return { statusCode: res.statusCode };
      },
      err(err: Error & { code?: string; statusCode?: number }) {
        // Message text can echo user input (e.g. validation errors), so log type and code only.
        return {
          type: err.name,
          message: err.code ?? err.name,
          code: err.code,
          statusCode: err.statusCode,
          stack: err.stack?.split('\n').slice(1, 6).join('\n') ?? '',
        };
      },
    },
  };
}
