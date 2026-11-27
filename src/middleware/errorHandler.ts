import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/appError.ts";

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      status: false,
      error: {
        code: "INVALID_REQUEST",
        message: "Request body is invalid",
        issues: err.issues,
      },
    });
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      status: false,
      code: err.code,
      message: err.message,
      ...(Object.keys(err?.errors).length? { errors: err.errors } : {})
    });
  }

  return res.status(500).json({
    status: false,
    code: "INTERNAL_SERVER_ERROR",
    message: "Internal Server Error",
  });
}
