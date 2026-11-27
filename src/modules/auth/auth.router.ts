import { Router } from "express";
import {
  authSchema,
  forgotPasswordSchema,
  registerSchema,
  resetPasswordSchema,
  verifySchema,
} from "./auth.schema.ts";
import { prisma } from "../../config/prisma.ts";
// import { AppError } from "../../utils/appError.ts";
import { sendSuccess } from "../../utils/sendSuccess.ts";
import {
  clearAuthCookie,
  createToken,
  hashPassword,
  hasToken,
  SESSION_DAYS,
  setAuthCookie,
  verifyPassword,
} from "../../utils/auth.utils.ts";
import { AppError } from "../../utils/appError.ts";
import { authLimiter } from "./auth.middleware.ts";
import { encryptEmail } from "../../config/emailCrypto.ts";

const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  const body = registerSchema.parse(req.body);

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  const exsisting = await prisma.user.findUnique({
    where: {
      email: body.email,
    },
  });

  if (exsisting) {
    return sendSuccess(
      res,
      "If eligible, please check your email for next steps.",
      202,
    );
  }

  const token = createToken();

  const passwordHash = await hashPassword(body.password);

  console.log(body);

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        fullName: body.fullName,
        email: body.email,
        passwordHash: passwordHash,
        role: "CLIENT",
        status: "UNVERIFIED",
        clientProfile: {
          create: {
            phone: body.phone,
          },
        },
        enrollmentsAsClient: {
          create: {
            status: "PENDING",
          },
        },
      },
    });

    console.log(user, hasToken(token), {
      userId: user.id,
      type: "VERIFY_EMAIL",
      tokenHash: hasToken(token),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    const record = await tx.authToken.create({
      data: {
        userId: user.id,
        type: "VERIFY_EMAIL",
        tokenHash: hasToken(token),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    console.log("rec", record);

    const verifyURL = `${process.env.FRONTEND_URL}/verify-email?token=${token}`;

    await tx.emailOutbox.create({
      data: {
        encryptedPayload: encryptEmail({
          to: user.email,
          subject: "Verify your email",
          html: `<a href="${verifyURL.toString()}">Verify email</a>`,
          text: `Verify your email: ${verifyURL.toString()}`,
        }),
        validUntil: expiresAt,
      },
    });

    return sendSuccess(
      res,
      "If eligible, please check your email for next steps.",
      202,
    );
  });
});

authRouter.post("/verify-email", async (req, res) => {
  const body = verifySchema.parse(req.body);

  await prisma.$transaction(async (tx) => {
    const record = await tx.authToken.findFirst({
      where: {
        tokenHash: hasToken(body.token),
        type: "VERIFY_EMAIL",
        expiresAt: {
          gt: new Date(),
        },
      },
    });

    console.log(record, body.token, hasToken(body.token));

    if (!record) {
      throw new AppError(
        400,
        "INVALID_VERIFICATION_TOKEN",
        "Link is invalid or expired",
      );
    }

    const consumed = await tx.authToken.deleteMany({
      where: {
        id: record.id,
        tokenHash: record.tokenHash,
        type: "VERIFY_EMAIL",
      },
    });

    if (consumed.count !== 1) {
      throw new AppError(
        400,
        "INVALID_VERIFICATION_TOKEN",
        "Link was already used",
      );
    }

    const activated = await tx.user.updateMany({
      where: {
        id: record.userId,
        status: "UNVERIFIED",
        role: "CLIENT",
      },
      data: {
        status: "ACTIVE",
      },
    });

    if (activated.count !== 1) {
      throw new AppError(
        409,
        "ACCOUNT_NOT_ELIGIBLE",
        "Account cannot be activated",
      );
    }

    await tx.authToken.deleteMany({
      where: {
        userId: record.userId,
        type: "VERIFY_EMAIL",
      },
    });
  });

  return sendSuccess(res, "Email verified. You can now log in.", 200);
});

authRouter.post("/login", async (req, res) => {
  const body = authSchema.parse(req.body);

  const user = await prisma.user.findUnique({
    where: {
      email: body.email,
    },
  });

  const password = user?.passwordHash
    ? verifyPassword(user.passwordHash, body.password)
    : false;

  if (!user || !password) {
    throw new AppError(400, "INVALID CREDENTIALS", "invalid creadentials");
  }

  const token = createToken();
  setAuthCookie(res, token);

  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: token,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86400 * 1000),
    },
  });

  return sendSuccess(res, "login successfull", 200, {
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    redirectTo:
      user.role === "COACH" ? "/coach/dashboard" : "/client/dashboard",
  });
});

authRouter.post("/reset-password", authLimiter, async (req, res) => {
  const body = resetPasswordSchema.parse(req.body);

  const tokenHashed = hasToken(body.token);
  const passwordHashed = await hashPassword(body.password);

  await prisma.$transaction(async (tx) => {
    const record = await prisma.authToken.findUnique({
      where: {
        tokenHash: tokenHashed,
        type: "PASSWORD_RESET",
        expiresAt: {
          gt: new Date(),
        },
      },
    });

    if (!record) {
      throw new AppError(
        400,
        "INVALID_RESET_TOKEN",
        "Reset link is invalid or expired",
      );
    }

    const consumed = await tx.authToken.deleteMany({
      where: {
        id: record.id,
        tokenHash: tokenHashed,
        expiresAt: {
          gt: new Date(),
        },
      },
    });

    if (consumed.count !== 1) {
      throw new AppError(
        400,
        "INVALID_RESET_TOKEN",
        "Reset link is invalid or expired",
      );
    }

    const changed = await prisma.user.updateMany({
      where: {
        id: record.id,
        status: "ACTIVE",
      },
      data: {
        passwordHash: passwordHashed,
      },
    });

    if (changed.count !== 1) {
      throw new AppError(
        409,
        "ACCOUNT_NOT_ELIGIBLE",
        "Account is not eligible for password reset",
      );
    }

    await tx.session.deleteMany({
      where: {
        userId: record.id,
      },
    });

    await tx.authToken.deleteMany({
      where: {
        userId: record.userId,
        type: "PASSWORD_RESET",
      },
    });
  });

  clearAuthCookie(res);

  return sendSuccess(res, "Password updated successfully");
});

authRouter.post("/forgot-password", authLimiter, async (req, res) => {
  const body = forgotPasswordSchema.parse(req.body);

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const user = await prisma.user.findFirst({
    where: {
      email: body.email,
    },
  });

  if (user && user.status === "ACTIVE") {
    const token = createToken();

    await prisma.authToken.create({
      data: {
        userId: user.id,
        type: "PASSWORD_RESET",
        tokenHash: token,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    const resetLink =
      `${process.env.FRONTEND_URL}` + `/reset-password?token=${token}`;

    await prisma.emailOutbox.create({
      data: {
        encryptedPayload: encryptEmail({
          to: user.email,
          subject: "Verify your email",
          html: `<a href="${resetLink.toString()}">Verify email</a>`,
          text: `Verify your email: ${resetLink.toString()}`,
        }),
        validUntil: expiresAt,
      },
    });
  }

  sendSuccess(res, "If an account exists, a reset link will be sent.");
});

authRouter.post("/resend-verification", async (req, res) => {
  const body = req.body;
  const user = await prisma.user.findUnique({
    where: body.email,
  });

  if (!user) {
    throw new AppError(404, "USER_NOT_FOUND", "email not found");
  }

  const token = createToken();

  prisma.$transaction(async (tx) => {
    await tx.authToken.updateMany({
      where: {
        userId: user.id,
        type: "VERIFY_EMAIL",
      },
      data: {
        tokenHash: hasToken(token),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    const verifyURL = `${process.env.FRONTEND_URL}/verify-email?token=${token}`;

    await tx.emailOutbox.create({
      data: {
        encryptedPayload: encryptEmail({
          to: user.email,
          subject: "Verify your email",
          html: `<a href="${verifyURL.toString()}">Verify email</a>`,
          text: `Verify your email: ${verifyURL.toString()}`,
        }),
        validUntil: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    return sendSuccess(
      res,
      "Email Sent successfully",
      202,
    );
  });
});

export default authRouter;
