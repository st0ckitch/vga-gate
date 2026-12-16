/** Errors a user may see. `code` is a key under "errors" in messages/*.json. */
export class AppError extends Error {
  constructor(
    public code: string,
    public params?: Record<string, string | number>,
  ) {
    super(code);
  }
}
/** Used for "does not exist" AND "exists but not yours", so the two cannot be told apart. */
export class NotFoundError extends AppError {
  constructor() {
    super("notFound");
  }
}
export class ForbiddenError extends AppError {
  constructor() {
    super("forbidden");
  }
}
