import argon2 from "argon2";
import { createHash, randomBytes } from "node:crypto";
import type { Response } from "express";

const COOKIE_NAME = "fws_session";

export const isProduction = process.env.NODE_ENV === "production";

export const SESSION_DAYS = 7;

export function createToken() {
  return randomBytes(32).toString("hex");
}

export function hasToken(token: string) {
    return createHash("sha256").update(token).digest("hex")
}

const baseCookie = {
  httpOnly: true,
  secure: isProduction,
  sameSite: "strict" as const,
  path: "/"
};

export function setAuthCookie(response: Response, token: string) {
    return response.cookie(COOKIE_NAME, token, {
        ...baseCookie,
        maxAge: SESSION_DAYS * 86400 * 1000
    })
}

export function clearAuthCookie(response: Response) {
    return response.clearCookie(COOKIE_NAME, baseCookie)
}

export function hashPassword(password: string) {
  return argon2.hash(password, {
    type: argon2.argon2id,
  });
}

export function verifyPassword(hash: string, password: string) {
  return argon2.verify(hash, password);
}

