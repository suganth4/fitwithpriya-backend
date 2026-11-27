import { prisma } from "../config/prisma.ts";
import { emailQueue } from "../queues/emailQueue.ts";


const sleep = (ms: number) =>
  new Promise(resolve => setTimeout(resolve, ms));

const states = ["PENDING", "QUEUED"];
let stopping = false;

process.on("SIGTERM", () => { stopping = true; });
process.on("SIGINT", () => { stopping = true; });

async function dispatchEmails() {

  const now = new Date();

  const rows = await prisma.emailOutbox.findMany({
    where: {
      status: { in: states },
      nextCheckAt: { lte: now }
    },
    orderBy: { nextCheckAt: "asc" },
    take: 50
  });

  for (const row of rows) {
    // Claim the opportunity to check this record.
    const claimed = await prisma.emailOutbox.updateMany({
      where: {
        id: row.id,
        status: { in: states },
        nextCheckAt: { lte: new Date() }
      },
      data: {
        nextCheckAt: new Date(Date.now() + 60_000)
      }
    });

    if (claimed.count !== 1) continue;

    try {
      const jobId = `email-${row.id}`;

      const existing = await emailQueue.getJob(jobId);

      if (!existing) {
        await emailQueue.add(
          "send-email",
          { outboxId: row.id },
          {
            jobId,
            attempts: 5,
            backoff: {
              type: "exponential",
              delay: 30_000
            },
            removeOnComplete: {
              age: 24 * 3600,
              count: 10000
            },
            removeOnFail: false
          }
        );
      } else {
        const jobState = await existing.getState();

        if (
          jobState === "failed" ||
          jobState === "completed"
        ) {
          await prisma.emailOutbox.updateMany({
            where: {
              id: row.id,
              status: { in: states }
            },
            data: {
              status: jobState === "failed"
                ? "FAILED"
                : "NEEDS_REVIEW",
              lastError: `Queue job state: ${jobState}`
            }
          });

          continue;
        }
      }

      await prisma.emailOutbox.updateMany({
        where: {
          id: row.id,
          status: { in: states }
        },
        data: {
          status: "QUEUED"
        }
      });
    } catch (error) {
      console.error("Dispatch failed:", row.id, error);
      // Record remains eligible for a later check.
    }
  }
}

async function main() {
  while (!stopping) {
    try {
      await dispatchEmails();
    } catch (error) {
      console.error("Dispatcher error:", error);
    }

    if (!stopping) await sleep(5000);
  }

  await emailQueue.close();
  await prisma.$disconnect();
}

main().catch(error => {
  console.error("Fatal dispatcher error:", error);
  process.exitCode = 1;
});
