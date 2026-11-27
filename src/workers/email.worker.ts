
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { Resend } from "resend";
import { prisma } from "../config/prisma.ts";
import { decryptEmail } from "../config/emailCrypto.ts";

const connection = new Redis(
  process.env.REDIS_URL || "",
  {
    maxRetriesPerRequest: null
  }
);

const resend = new Resend(
  process.env.RESEND_API_KEY
);

const terminalStates = [
  "SENT",
  "FAILED",
  "EXPIRED",
  "NEEDS_REVIEW"
];

const worker = new Worker(
  "emails",

  async (job) => {
    const row = await prisma.emailOutbox.findUnique({
      where: {
        id: job.data.outboxId
      }
    });

    // Already handled, or record was removed.
    if (!row || terminalStates.includes(row.status)) {
      return;
    }

    // Do not send expired verification links.
    if (
      row.validUntil &&
      row.validUntil <= new Date()
    ) {
      await prisma.emailOutbox.updateMany({
        where: {
          id: row.id,
          status: { in: ["PENDING", "QUEUED"] }
        },
        data: {
          status: "EXPIRED",
          encryptedPayload: null
        }
      });

      return;
    }

    if (!row.encryptedPayload) {
      throw new Error("Missing email payload");
    }

    const payload = decryptEmail(
      row.encryptedPayload
    );

    // Only the actual email sending happens here.
    const { data, error } = await resend.emails.send(
      {
        from: process.env.EMAIL_FROM || "",
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text
      },
      {
        idempotencyKey: `outbox-${row.id}`
      }
    );

    if (error) {
      throw new Error(error.message);
    }

    // Save success BEFORE completing the BullMQ job.
    const result = await prisma.emailOutbox.updateMany({
      where: {
        id: row.id,
        status: { in: ["PENDING", "QUEUED"] }
      },
      data: {
        status: "SENT",
        sentAt: new Date(),
        providerMessageId: data.id,
        encryptedPayload: null,
        lastError: null
      }
    });

    if (result.count !== 1) {
      throw new Error(
        "Unable to record email send state"
      );
    }

    console.log("Email accepted by Resend:", row.id);
  },

  {
    connection,
    concurrency: 3,

    limiter: {
      max: 2,
      duration: 1000
    }
  }
);

worker.on("failed", (job, error) => {
  console.error(
    "Email job failed:",
    job?.id,
    error.message
  );
});

worker.on("stalled", jobId => {
  console.warn("Stalled email job:", jobId);
});

worker.on("error", error => {
  console.error("Worker error:", error);
});

// Graceful shutdown.
let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  await worker.close();
  await connection.quit();
  await prisma.$disconnect();
}

process.on("SIGTERM", () => {
  shutdown().catch(console.error);
});

process.on("SIGINT", () => {
  shutdown().catch(console.error);
});
