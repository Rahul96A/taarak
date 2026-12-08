export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'HttpError';
  }
}

export const notFound = (code = 'not_found'): HttpError => new HttpError(404, code);
export const badRequest = (code: string, message?: string): HttpError => new HttpError(400, code, message);
export const forbidden = (code = 'forbidden'): HttpError => new HttpError(403, code);
export const conflict = (code: string): HttpError => new HttpError(409, code);
export const unauthorized = (code = 'unauthorized'): HttpError => new HttpError(401, code);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertUuid(id: string, code = 'not_found'): void {
  if (!UUID_RE.test(id)) throw notFound(code);
}
