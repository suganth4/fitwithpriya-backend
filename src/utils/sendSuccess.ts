import type { Response } from "express";

export function sendSuccess(res: Response, message: string, statusCode: number = 200, data?: unknown,) {
    return res.status(statusCode).json({
        status: true,
        message,
        data
    })
}