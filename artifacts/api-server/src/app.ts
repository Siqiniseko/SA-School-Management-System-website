import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { errorHandler } from "./lib/http";
import { logger } from "./lib/logger";

const app: Express = express();

app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// Logins travel in the Authorization header, not in cookies, so another website cannot
// act as the user. Set CORS_ORIGINS (comma separated) to also limit which sites may call the API.
const origins = process.env.CORS_ORIGINS?.split(",").map((o) => o.trim()).filter(Boolean);
app.use(cors({ origin: origins?.length ? origins : true, credentials: true }));

// An 8MB file is about 11MB once encoded for upload
app.use("/api/uploads", express.json({ limit: "12mb" }));
app.use(express.json({ limit: "200kb" }));

app.use("/api", router);
app.use(errorHandler);

export default app;
