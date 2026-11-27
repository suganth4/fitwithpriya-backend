import { email, z } from "zod";

export const registerSchema = z.object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().transform((v) => {
        return v.trim().toLowerCase();
    }),
    password: z.string().min(12).max(128),
    phone: z.string().trim().min(8).max(20)
})

export const verifySchema = z.object({
    token: z.string().regex(/^[a-f0-9]{64}$/)
})

export const authSchema = z.object({
    email: z.string().transform((v) => {
        return v.trim().toLowerCase();
    }),
    password: z.string().min(12).max(128),
})

export const forgotPasswordSchema = z.object({
    email: z.string().transform((v) => {
        return v.trim().toLowerCase();
    }),
})

export const resetPasswordSchema = z.object({
    token: z.string().regex(/^[a-f0-9]{64}$/),
    password: z.string().min(12).max(128),
})