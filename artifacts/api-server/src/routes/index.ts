import { Router, type IRouter } from "express";
import { requireAuth } from "../lib/auth";
import { HttpError } from "../lib/http";
import healthRouter from "./health";
import docsRouter from "./docs";
import authRouter from "./auth";
import usersRouter from "./users";
import learnersRouter from "./learners";
import classesRouter from "./classes";
import subjectsRouter from "./subjects";
import attendanceRouter from "./attendance";
import marksRouter from "./marks";
import notificationsRouter from "./notifications";
import feesRouter from "./fees";
import paymentsRouter from "./payments";
import timetableRouter from "./timetable";
import materialsRouter from "./materials";
import uploadsRouter, { profilePhotosRouter } from "./uploads";
import virtualClassesRouter from "./virtual-classes";
import dashboardRouter from "./dashboard";

const router: IRouter = Router();

// Public
router.use(healthRouter);
router.use(docsRouter);
router.use(authRouter);
router.use(profilePhotosRouter);

// Everything below needs a valid login. Each router then checks the role.
router.use(requireAuth);
router.use(usersRouter);
router.use(learnersRouter);
router.use(classesRouter);
router.use(subjectsRouter);
router.use(attendanceRouter);
router.use(marksRouter);
router.use(notificationsRouter);
router.use(feesRouter);
router.use(paymentsRouter);
router.use(timetableRouter);
router.use(materialsRouter);
router.use(uploadsRouter);
router.use(virtualClassesRouter);
router.use(dashboardRouter);

router.use(() => {
  throw new HttpError(404, "Not found");
});

export default router;
