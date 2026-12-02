import { z } from "zod";

type Context = { params: Promise<Record<string, string>> };

/**
 * Wraps an API route handler whose dynamic segments are UUIDs: a malformed id answers 404 instead of
 * reaching Postgres, which throws on an invalid uuid (error 500).
 */
export function withUuidParams<C extends Context, R extends Response | undefined>(handler: (request: Request, context: C) => Promise<R>) {
  return async (request: Request, context: C): Promise<R | Response> => {
    const params = await context.params;
    if (Object.values(params).some((value) => !z.uuid().safeParse(value).success)) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
    return handler(request, context);
  };
}
