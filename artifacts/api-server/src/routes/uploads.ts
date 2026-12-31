import crypto from "node:crypto";
import path from "node:path";
import { Router, type IRouter, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, uploadsTable } from "@workspace/db";
import { UploadFileBody } from "@workspace/api-zod";
import { currentUser } from "../lib/auth";
import { HttpError, parse } from "../lib/http";
import { visibleMaterials } from "./materials";

const router: IRouter = Router();
export const profilePhotosRouter: IRouter = Router();

const MAX_BYTES = 8 * 1024 * 1024;

// The type we send back comes from this list, never from the uploader, so a file
// can not pretend to be a web page.
const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

async function sendUpload(res: Response, folder: string, id: string): Promise<void> {
  const [file] = await db
    .select()
    .from(uploadsTable)
    .where(and(eq(uploadsTable.id, id), eq(uploadsTable.folder, folder)));
  if (!file) throw new HttpError(404, "File not found");
  res.set({
    "Content-Type": file.contentType,
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "private, max-age=86400",
  });
  res.send(Buffer.from(file.data, "base64"));
}

// Photos are shown with <img>, which cannot send a login. Their names are random and unguessable.
profilePhotosRouter.get("/uploads/profiles/:id", async (req, res): Promise<void> => {
  await sendUpload(res, "profiles", req.params.id);
});

router.post("/uploads", async (req, res): Promise<void> => {
  const user = currentUser(req);
  const { folder, fileName, data } = parse(UploadFileBody, req.body);
  if (folder !== "profiles" && user.role !== "teacher" && user.role !== "admin") {
    throw new HttpError(403, "Only teachers can upload files");
  }

  const extension = path.extname(fileName).toLowerCase();
  const contentType = TYPES[extension];
  if (!contentType) throw new HttpError(400, "This file type is not allowed");
  if (folder === "profiles" && !contentType.startsWith("image/")) {
    throw new HttpError(400, "Profile photos must be JPG, PNG, WebP or GIF images");
  }

  const bytes = Buffer.from(data.replace(/^data:[^,]*,/, ""), "base64");
  if (bytes.length === 0) throw new HttpError(400, "The file is empty");
  if (bytes.length > MAX_BYTES) throw new HttpError(413, "Files must be 8MB or smaller");

  const id = `${crypto.randomUUID()}${extension}`;
  const name = path.basename(fileName).slice(0, 120);
  await db.insert(uploadsTable).values({ id, folder, fileName: name, contentType, data: bytes.toString("base64"), uploadedBy: user.id });
  res.status(201).json({ url: `/api/uploads/${folder}/${id}`, fileName: name, contentType, size: bytes.length });
});

/** A file can be opened by whoever may see the material or record it belongs to. */
router.get("/uploads/:folder/:id", async (req, res): Promise<void> => {
  const { folder, id } = req.params;
  const url = `/api/uploads/${folder}/${id}`;
  if (!(await visibleMaterials(currentUser(req))).some((m) => m.fileUrl === url)) {
    throw new HttpError(404, "File not found");
  }
  await sendUpload(res, folder, id);
});

export default router;
