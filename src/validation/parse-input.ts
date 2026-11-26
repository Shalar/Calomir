/**
 * Purpose: Validates untrusted input against a zod schema.
 * Responsibilities: Return the parsed value or throw InvalidInputError with readable issues.
 * Public APIs: parseInput
 * Dependencies: zod, ../errors/app-errors
 * Notes: Use for every request body, query and header the server reads.
 */
import type { z } from "zod";
import { InvalidInputError } from "../errors/app-errors.js";

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  const issues = parsed.error.issues.map((issue) =>
    issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message,
  );
  throw new InvalidInputError("The request is invalid.", issues);
}
