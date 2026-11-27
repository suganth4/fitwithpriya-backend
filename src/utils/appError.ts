export class AppError extends Error {
  statusCode: number;
  code: string;
  errors: Record<string, string>

  constructor(
    statusCode: number,
    code: string,
    message: string,
    errors?: Record<string, string>
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors ?? {}
  }
}
