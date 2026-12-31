import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, materialsTable, subjectsTable, usersTable, type Material, type User } from "@workspace/db";
import { ListMaterialsQueryParams, CreateMaterialBody, DeleteMaterialParams } from "@workspace/api-zod";
import { visibleLearners } from "../lib/access";
import { allow, currentUser } from "../lib/auth";
import { HttpError, parse, requireText, safeLink } from "../lib/http";

const router: IRouter = Router();

async function format(materials: Material[]) {
  const subjects = new Map((await db.select().from(subjectsTable)).map((s) => [s.id, s]));
  const users = new Map((await db.select().from(usersTable)).map((u) => [u.id, u.fullName]));
  return materials.map((m) => ({
    ...m,
    subjectName: (m.subjectId && subjects.get(m.subjectId)?.name) || null,
    uploaderName: (m.uploadedBy && users.get(m.uploadedBy)) || null,
    createdAt: m.createdAt.toISOString(),
  }));
}

/**
 * Records (registers, reports) are private to the teacher who uploaded them and the admin.
 * Learners and parents get material for the learner's class or grade, and general material.
 */
export async function visibleMaterials(user: User): Promise<Material[]> {
  const all = await db.select().from(materialsTable).orderBy(materialsTable.id);
  if (user.role === "admin") return all;
  if (user.role === "teacher") return all.filter((m) => m.type !== "record" || m.uploadedBy === user.id);
  if (user.role !== "learner" && user.role !== "parent") return [];

  const learners = await visibleLearners(user);
  const subjectGrades = new Map((await db.select().from(subjectsTable)).map((s) => [s.id, s.grade]));
  return all.filter((m) => {
    if (m.type === "record") return false;
    const grade = m.grade || (m.subjectId != null ? subjectGrades.get(m.subjectId) : null);
    return learners.some((l) => (m.classId == null || m.classId === l.classId) && (!grade || grade === l.grade));
  });
}

router.get("/materials", async (req, res): Promise<void> => {
  const { subjectId, classId, type } = parse(ListMaterialsQueryParams, req.query);
  const materials = (await visibleMaterials(currentUser(req))).filter(
    (m) =>
      (subjectId == null || m.subjectId === subjectId) &&
      (classId == null || m.classId === classId) &&
      (type == null || m.type === type),
  );
  res.json(await format(materials));
});

router.post("/materials", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const data = parse(CreateMaterialBody, req.body);
  const [material] = await db
    .insert(materialsTable)
    .values({
      title: requireText(data.title, "Title"),
      description: data.description?.trim() || null,
      type: data.type,
      subjectId: data.subjectId ?? null,
      classId: data.classId ?? null,
      grade: data.grade?.trim() || null,
      fileUrl: safeLink(data.fileUrl, "The link"),
      uploadedBy: currentUser(req).id,
    })
    .returning();
  res.status(201).json((await format([material]))[0]);
});

router.delete("/materials/:id", allow("admin", "teacher"), async (req, res): Promise<void> => {
  const { id } = parse(DeleteMaterialParams, req.params);
  const user = currentUser(req);
  const [material] = await db.select().from(materialsTable).where(eq(materialsTable.id, id));
  if (!material) throw new HttpError(404, "Material not found");
  if (user.role !== "admin" && material.uploadedBy !== user.id) {
    throw new HttpError(403, "You can only delete your own uploads");
  }
  await db.delete(materialsTable).where(eq(materialsTable.id, id));
  res.sendStatus(204);
});

export default router;
