import * as v from "valibot";

export interface ValidationIssue {
  path: string;
  reason: string;
}

/** Structured HTTP error: { error: { code, message } } on the wire. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues?: ValidationIssue[];
  constructor(
    status: number,
    code: string,
    message: string,
    issues?: ValidationIssue[],
  ) {
    super(message);
    this.status = status;
    this.code = code;
    if (issues !== undefined) this.issues = issues;
  }
}

/** Unknown errors become a generic 500; details never reach the client. */
export function toErrorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    const body = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.issues ? { issues: err.issues } : {}),
      },
    };
    return Response.json(body, { status: err.status });
  }
  const body = { error: { code: "internal_error", message: "Internal server error." } };
  return Response.json(body, { status: 500 });
}

export const MAX_BODY_BYTES = 10 * 1024 * 1024;

export async function readJsonBody(req: Request): Promise<unknown> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    throw new HttpError(413, "payload_too_large", "Request body is too large.");
  }
  // Count streamed bytes as they arrive: a chunked or length-less body
  // cannot grow past the cap merely by omitting content-length.
  if (req.body !== null) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value !== undefined) {
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new HttpError(413, "payload_too_large", "Request body is too large.");
        }
        chunks.push(value);
      }
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
    }
  }
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
  }
}

/**
 * Validate a parsed body against a shared Valibot schema. Shared schemas
 * are strict objects, so unknown fields are rejected whole. Issues carry
 * only a path and the issue type, never submitted values.
 */
export function parseWithSchema<T>(schema: v.GenericSchema<T>, data: unknown): T {
  const result = v.safeParse(schema, data);
  if (!result.success) {
    const issues = result.issues.map((issue) => ({
      path: (issue.path ?? []).map((p) => String(p.key)).join("."),
      reason: issue.type,
    }));
    throw new HttpError(400, "validation_failed", "Request body failed validation.", issues);
  }
  return result.output;
}

export async function parseJsonBody<T>(req: Request, schema: v.GenericSchema<T>): Promise<T> {
  return parseWithSchema(schema, await readJsonBody(req));
}
