// Starts the built server and tests it over HTTP.
// Uses the in-memory database, or a real empty one with TEST_DATABASE_URL.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const PORT = 18099;
const BASE = `http://localhost:${PORT}/api`;
let server;

before(async () => {
  server = spawn("node", [fileURLToPath(new URL("../dist/index.mjs", import.meta.url))], {
    env: {
      ...process.env,
      PORT,
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "memory",
      SESSION_SECRET: "test",
      NODE_ENV: "production",
      LOG_LEVEL: "error",
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The server did not start");
});
after(() => server.kill());

async function call(token, method, path, body) {
  const response = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: response.status, data, headers: response.headers };
}

const tokens = {};
async function as(username, password = username.replace(/\d+$/, "") + "123") {
  if (!tokens[username]) {
    const { status, data } = await call(null, "POST", "/auth/login", { username, password });
    assert.equal(status, 200, JSON.stringify(data));
    tokens[username] = data.token;
  }
  const token = tokens[username];
  return {
    get: (path) => call(token, "GET", path),
    post: (path, body) => call(token, "POST", path, body),
    patch: (path, body) => call(token, "PATCH", path, body),
    delete: (path) => call(token, "DELETE", path),
  };
}
const ok = async (promise) => {
  const { status, data } = await promise;
  assert.ok(status < 300, `${status} ${JSON.stringify(data)}`);
  return data;
};
const learnerCalled = async (name) => (await ok((await as("admin")).get("/learners"))).find((l) => l.fullName === name);

test("nothing works without logging in", async () => {
  for (const path of ["users", "learners", "fees", "payments", "marks", "attendance", "materials", "dashboard/admin", "uploads/records/x.pdf", "nope"]) {
    assert.equal((await call(null, "GET", `/${path}`)).status, 401, path);
  }
  assert.equal((await call(null, "POST", "/users", { username: "h", password: "12345678", role: "admin", fullName: "H" })).status, 401);
  assert.equal((await call(null, "PATCH", "/users/1", { password: "12345678" })).status, 401);
  assert.equal((await call("bad.token", "GET", "/users")).status, 401);
});

test("each role only reaches its own pages", async () => {
  const [admin, teacher, learner, parent, accountant] = await Promise.all(
    ["admin", "teacher1", "learner1", "parent1", "accountant1"].map((u) => as(u)),
  );
  for (const user of [teacher, learner, parent, accountant]) {
    assert.equal((await user.get("/users")).status, 403);
    assert.equal((await user.patch("/users/1", { password: "hacked123" })).status, 403);
    assert.equal((await user.post("/classes", { name: "x", grade: "Gr 1" })).status, 403);
    assert.equal((await user.get("/dashboard/admin")).status, 403);
  }
  assert.equal((await learner.get("/dashboard/accountant")).status, 403);
  assert.equal((await teacher.get("/fees")).status, 403);
  assert.equal((await learner.post("/marks", {})).status, 403);
  assert.equal((await admin.get("/users")).data[0].passwordHash, undefined);

  assert.deepEqual((await ok(learner.get("/learners"))).map((l) => l.fullName), ["Amahle Zulu"]);
  assert.deepEqual((await ok(parent.get("/learners"))).map((l) => l.fullName), ["Amahle Zulu", "Lethabo Mokoena"]);
  const other = await learnerCalled("Riyaad Jacobs");
  for (const user of [learner, parent]) {
    assert.equal((await user.get(`/learners/${other.id}`)).status, 404);
    assert.equal((await user.get(`/marks/progress/${other.id}`)).status, 404);
    assert.ok((await ok(user.get("/fees"))).every((f) => f.learnerId !== other.id));
  }
  const parent2 = (await ok(admin.get("/users"))).find((u) => u.username === "parent2");
  assert.equal((await parent.get(`/dashboard/parent/${parent2.id}`)).status, 403);
});

test("every dashboard loads", async () => {
  for (const name of ["teacher1", "learner1", "parent1"]) {
    const user = await as(name);
    const me = await ok(user.get("/auth/me"));
    await ok(user.get(`/dashboard/${me.role}/${me.id}`));
  }
  await ok((await as("accountant1")).get("/dashboard/accountant"));
  const dashboard = await ok((await as("admin")).get("/dashboard/admin"));
  assert.equal(dashboard.totalLearners, 3);
  assert.deepEqual(dashboard.gradeDistribution.map((g) => g.grade), ["Gr 10", "Gr 11", "Gr 12"]);
});

test("attendance is one record per learner per day", async () => {
  const [teacher, learner] = [await as("teacher1"), await learnerCalled("Amahle Zulu")];
  const date = "2026-01-20";
  for (const status of ["present", "absent"]) await ok(teacher.post("/attendance", { learnerId: learner.id, date, status }));
  const records = await ok((await as("learner1")).get(`/attendance?date=${date}`));
  assert.deepEqual(records.map((r) => r.status), ["absent"]);
  assert.equal((await teacher.post("/attendance", { learnerId: learner.id, date: "2999-01-01", status: "late" })).status, 400);
  assert.equal((await (await as("teacher2")).post("/attendance", { learnerId: learner.id, date, status: "late" })).status, 403);
});

test("marks are checked and reach the right learner", async () => {
  const [teacher, learner] = [await as("teacher1"), await learnerCalled("Amahle Zulu")];
  const subjects = await ok(teacher.get("/subjects"));
  const maths = subjects.find((s) => s.code === "MATH10");
  const mark = { learnerId: learner.id, subjectId: maths.id, assessmentType: "test", assessmentName: "Test 1", score: 30, maxScore: 40, term: 1 };
  assert.equal((await teacher.post("/marks", { ...mark, score: 41 })).status, 400);
  assert.equal((await teacher.post("/marks", { ...mark, maxScore: 0, score: 0 })).status, 400);
  assert.equal((await teacher.post("/marks", { ...mark, subjectId: subjects.find((s) => s.code === "ENG10").id })).status, 403);
  const saved = await ok(teacher.post("/marks", mark));
  assert.equal(saved.percentage, 75);
  assert.equal((await ok(teacher.patch(`/marks/${saved.id}`, { score: 20 }))).percentage, 50);
  assert.equal((await (await as("teacher2")).delete(`/marks/${saved.id}`)).status, 403);
  const progress = await ok((await as("learner1")).get(`/marks/progress/${learner.id}`));
  assert.equal(progress.overallAverage, 50);
});

test("a parent's payment only counts once the office confirms it", async () => {
  const [parent, office, learner] = [await as("parent1"), await as("accountant1"), await learnerCalled("Amahle Zulu")];
  const fee = await ok(office.post("/fees", { learnerId: learner.id, description: "Trip", totalAmount: 10000, dueDate: "2999-01-01", term: 1, year: 2026 }));
  assert.equal(fee.status, "outstanding");
  const pay = (user, amount, paymentMethod = "eft") => user.post("/payments", { feeId: fee.id, learnerId: learner.id, amount, paymentMethod });
  const current = async () => (await ok(parent.get("/fees"))).find((f) => f.id === fee.id);

  for (const amount of [0, -5, 10.5, 10001]) assert.equal((await pay(parent, amount)).status, 400, String(amount));
  assert.equal((await pay(parent, 100, "credit_card")).status, 400);
  assert.equal((await pay(await as("learner1"), 100)).status, 403);

  const payment = await ok(pay(parent, 6000));
  assert.equal(payment.status, "pending");
  assert.equal((await current()).amountPaid, 0);
  assert.equal((await pay(parent, 6000)).status, 400);
  assert.equal((await parent.patch(`/payments/${payment.id}/status`, { status: "completed" })).status, 403);

  const both = await Promise.all([1, 2].map(() => office.patch(`/payments/${payment.id}/status`, { status: "completed" })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual([(await current()).amountPaid, (await current()).status], [6000, "partial"]);

  await ok(pay(office, 4000, "cash"));
  assert.equal((await current()).status, "paid");
  assert.equal((await office.delete(`/fees/${fee.id}`)).status, 409);
  assert.equal((await ok(parent.get(`/payments/${payment.id}/receipt`))).status, "completed");
  assert.equal((await (await as("parent2")).get(`/payments/${payment.id}/receipt`)).status, 404);
});

test("a fee past its due date is overdue", async () => {
  const [office, learner] = [await as("accountant1"), await learnerCalled("Riyaad Jacobs")];
  const fee = await ok(office.post("/fees", { learnerId: learner.id, description: "Old", totalAmount: 500, dueDate: "2020-01-01", term: 1, year: 2020 }));
  assert.equal(fee.status, "overdue");
  assert.ok((await ok(office.get("/dashboard/accountant"))).overdueCount >= 1);
  assert.equal((await office.delete(`/fees/${fee.id}`)).status, 204);
});

test("uploads: private records, shared materials, safe types", async () => {
  const [teacher, learner] = [await as("teacher1"), await as("learner1")];
  const data = `data:text/plain;base64,${Buffer.from("hello").toString("base64")}`;
  assert.equal((await teacher.post("/uploads", { folder: "records", fileName: "x.html", data })).status, 400);
  assert.equal((await teacher.post("/uploads", { folder: "../etc", fileName: "x.txt", data })).status, 400);
  assert.equal((await learner.post("/uploads", { folder: "records", fileName: "x.txt", data })).status, 403);

  const record = await ok(teacher.post("/uploads", { folder: "records", fileName: "register.txt", data }));
  await ok(teacher.post("/materials", { title: "Register", type: "record", fileUrl: record.url }));
  const notes = await ok(teacher.post("/uploads", { folder: "materials", fileName: "notes.txt", data }));
  await ok(teacher.post("/materials", { title: "Notes", type: "notes", fileUrl: notes.url }));
  const open = (user, url) => user.get(url.replace("/api", ""));
  assert.equal((await open(teacher, record.url)).data, "hello");
  assert.equal((await open(learner, notes.url)).data, "hello");
  assert.equal((await open(learner, record.url)).status, 404);
  assert.equal((await open(await as("teacher2"), record.url)).status, 404);
  assert.deepEqual((await ok(learner.get("/materials"))).map((m) => m.title), ["Notes"]);
  assert.equal((await teacher.post("/materials", { title: "Bad", type: "notes", fileUrl: "javascript:alert(1)" })).status, 400);

  // The in-memory database cannot take very long values; PostgreSQL gets the full 8MB
  const size = process.env.TEST_DATABASE_URL ? 8 * 1024 * 1024 : 100 * 1024;
  const big = `data:image/png;base64,${Buffer.alloc(size).toString("base64")}`;
  const photo = await ok(learner.post("/uploads", { folder: "profiles", fileName: "me.png", data: big }));
  assert.equal((await fetch(BASE + photo.url.replace("/api", ""))).headers.get("content-type"), "image/png");
});

test("virtual classes reach the class they are for", async () => {
  const teacher = await as("teacher1");
  const cls = (await ok(teacher.get("/classes"))).find((c) => c.name === "Grade 10A");
  const lesson = { title: "Live", teacherId: 1, classId: cls.id, meetingUrl: "https://meet.example/a", scheduledAt: "2999-01-01T08:00:00Z" };
  assert.equal((await teacher.post("/virtual-classes", { ...lesson, meetingUrl: "javascript:alert(1)" })).status, 400);
  const saved = await ok(teacher.post("/virtual-classes", lesson));
  assert.equal(saved.teacherName, "Ms Thandi Dlamini");
  assert.equal((await ok((await as("learner1")).get("/virtual-classes"))).length, 1);
  assert.equal((await ok((await as("learner2")).get("/virtual-classes"))).length, 0);
  assert.equal((await (await as("teacher2")).patch(`/virtual-classes/${saved.id}/status`, { status: "live" })).status, 404);
});

test("timetable refuses double bookings", async () => {
  const admin = await as("admin");
  const [cls, other] = await ok(admin.get("/classes"));
  const subject = (await ok(admin.get("/subjects")))[0];
  const entry = { classId: cls.id, subjectId: subject.id, teacherId: subject.teacherId, dayOfWeek: "Monday", startTime: "08:00", endTime: "09:00" };
  await ok(admin.post("/timetable", entry));
  assert.equal((await admin.post("/timetable", { ...entry, startTime: "08:30", endTime: "09:30" })).status, 409);
  assert.equal((await admin.post("/timetable", { ...entry, classId: other.id })).status, 409);
  assert.equal((await admin.post("/timetable", { ...entry, startTime: "10:00", endTime: "09:30" })).status, 400);
  await ok(admin.post("/timetable", { ...entry, startTime: "09:00", endTime: "10:00" }));
});

test("notices reach only the people they are for", async () => {
  const admin = await as("admin");
  const user = await ok((await as("parent1")).get("/auth/me"));
  await ok(admin.post("/notifications", { title: "Private", message: "m", type: "general", targetUserId: user.id }));
  await ok(admin.post("/notifications", { title: "Teachers", message: "m", type: "general", targetRole: "teacher" }));
  const titles = async (name) => (await ok((await as(name)).get("/notifications"))).map((n) => n.title);
  assert.deepEqual(await titles("parent1"), ["Private"]);
  assert.deepEqual(await titles("teacher1"), ["Teachers"]);
  assert.deepEqual(await titles("learner1"), []);
});

test("admin manages people with clear errors", async () => {
  const admin = await as("admin");
  const person = { username: "new.kid", password: "longenough", role: "learner", fullName: "New Kid" };
  assert.equal((await admin.post("/users", { ...person, password: "short" })).status, 400);
  const user = await ok(admin.post("/users", person));
  assert.equal((await admin.post("/users", person)).status, 409);
  const cls = (await ok(admin.get("/classes")))[0];
  const learner = await ok(admin.post("/learners", { admissionNumber: "N1", fullName: "New Kid", grade: "Gr 1", classId: cls.id, userId: user.id }));
  assert.equal(learner.grade, cls.grade);
  assert.equal((await ok((await as("new.kid", "longenough")).get("/learners")))[0].id, learner.id);
  assert.equal((await admin.post("/learners", { admissionNumber: "N1", fullName: "Copy", grade: "Gr 1" })).status, 409);
  assert.equal((await admin.delete(`/users/${user.id}`)).status, 409);
  assert.equal((await admin.delete(`/classes/${cls.id}`)).status, 409);
  const me = await ok(admin.get("/auth/me"));
  assert.equal((await admin.delete(`/users/${me.id}`)).status, 400);
  assert.equal((await admin.delete(`/learners/${learner.id}`)).status, 204);
  assert.equal((await admin.delete(`/users/${user.id}`)).status, 204);
});

test("changing a password ends old logins", async () => {
  const learner = await as("learner3");
  const me = await ok(learner.get("/auth/me"));
  await ok(learner.patch(`/users/${me.id}`, { email: null }));
  const { token } = await ok(learner.patch(`/users/${me.id}`, { password: "new-password" }));
  assert.equal((await learner.get("/auth/me")).status, 401);
  assert.equal((await call(token, "GET", "/auth/me")).data.email, null);
  assert.equal((await call(null, "POST", "/auth/login", { username: "learner3", password: "learner123" })).status, 401);
});

test("password guessing is slowed down", async () => {
  const guess = () => call(null, "POST", "/auth/login", { username: "nobody", password: "x" });
  for (let i = 0; i < 10; i++) assert.equal((await guess()).status, 401);
  assert.equal((await guess()).status, 429);
});

test("docs load", async () => {
  assert.match((await call(null, "GET", "/openapi.yaml")).data, /^openapi:/);
});
