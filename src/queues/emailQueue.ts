import { Queue } from 'bullmq';
import { Redis } from 'ioredis'

const connection = new Redis(
    process.env.REDIS_URL || "", {
        maxRetriesPerRequest: null
    }
)

export const emailQueue = new Queue("emails",{
    connection
})


emailQueue.on("error", (error) => {
    console.error('Email queue error', error)
})