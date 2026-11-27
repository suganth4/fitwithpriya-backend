import "dotenv/config";

import express from "express";
import cors from "cors";

import { errorHandler } from "./src/middleware/errorHandler.ts";
import authRegister from "./src/modules/auth/auth.router.ts"
import { sendSuccess } from "./src/utils/sendSuccess.ts";

const app = express();

app.use(express.json());
app.use(cors({
    origin: [
      "http://localhost:8081",
      "exp://10.253.105.86:8081"
    ],
  }))

const PORT = Number(process.env.PORT) || 3000;

app.use('/api/v1/auth', (req, res, next) => {
  next()
},authRegister)

app.get('/healthCheck', (req, res) => {
  return sendSuccess(res, 'healthy')
})

app.use(errorHandler);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
