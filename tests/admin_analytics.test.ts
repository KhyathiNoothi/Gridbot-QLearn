import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type http from "node:http";
import { createApp } from "../server/app.ts";
import { createDatabase, type DbAdapter } from "../server/db.ts";
import { LabSession, createEmptyProgress } from "../shared/session.ts";
import { csvCell } from "../shared/analytics.ts";

class CookieClient {
  private baseUrl: string;
  private cookie = "";

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async req(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (this.cookie) headers.set("Cookie", this.cookie);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      const pair = setCookie.split(";")[0];
      this.cookie = pair.endsWith("=") ? "" : pair;
    }
    const contentType = res.headers.get("content-type") ?? "";
    const data = contentType.includes("application/json") ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
}

describe("Admin analytics API, RBAC & exports", () => {
  let db: DbAdapter;
  let server: http.Server;
  let baseUrl: string;
  const origAdminEmails = process.env.ADMIN_EMAILS;

  beforeAll(async () => {
    process.env.ADMIN_EMAILS = "admin@gridbot.test";
    db = await createDatabase(":memory:");
    const app = createApp(db);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (origAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = origAdminEmails;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
  });

  it("escapes CSV cells against formula injection", () => {
    expect(csvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvCell("+cmd")).toBe("'+cmd");
    expect(csvCell('hello, "world"')).toBe('"hello, ""world"""');
    expect(csvCell("plain")).toBe("plain");
  });

  it("enforces 401/403 RBAC and serves overview, users, detail, experiments, snapshots, roles, and exports", async () => {
    // 1. Unauthenticated blocked with 401
    const anon = new CookieClient(baseUrl);
    expect((await anon.req("/api/admin/overview")).status).toBe(401);
    expect((await anon.req("/api/admin/users")).status).toBe(401);
    expect((await anon.req("/api/admin/export/users.csv")).status).toBe(401);

    // 2. Regular learner blocked with 403
    const learner = new CookieClient(baseUrl);
    const learnerReg = await learner.req("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username: "student_one",
        email: "student1@gridbot.test",
        password: "password-123",
      }),
    });
    expect(learnerReg.status).toBe(201);
    expect(learnerReg.data.user.role).toBe("user");
    const learnerId = learnerReg.data.user.id;

    expect((await learner.req("/api/admin/overview")).status).toBe(403);
    expect((await learner.req("/api/admin/users")).status).toBe(403);
    expect((await learner.req("/api/admin/experiments")).status).toBe(403);
    expect((await learner.req("/api/admin/snapshots")).status).toBe(403);
    expect((await learner.req("/api/admin/export/cohort.json")).status).toBe(403);

    // Populate learner progress, Ch3 predictions, lab state, and snapshot
    const prog = createEmptyProgress();
    prog.task["c1-agent"] = true;
    prog.done["c1-agent"] = true;
    prog.answer["c1-agent"] =
      "The robot is the agent. The grid, walls, pit, goal and the rules for moves and rewards are the environment.";
    prog.done["q-table"] = true;
    prog.predict["q-table"] = [
      "The total discounted reward expected from square s if the robot goes → and then plays best",
      true,
    ];
    prog.predict["r-explore"] = ["To the big +10 goal", false];
    prog.activeChapter = 3;
    await learner.req("/api/progress", {
      method: "PUT",
      body: JSON.stringify({ progress: prog }),
    });

    const lab = new LabSession();
    lab.train(25);
    const serialized = lab.serialize(true);
    await learner.req("/api/lab/q-table", {
      method: "PUT",
      body: JSON.stringify({ state: serialized }),
    });
    await learner.req("/api/snapshots", {
      method: "POST",
      body: JSON.stringify({
        name: "My first starter run",
        experimentKey: "q-table",
        state: serialized,
      }),
    });

    // 3. Admin via ADMIN_EMAILS gets role='admin'
    const admin = new CookieClient(baseUrl);
    const adminReg = await admin.req("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username: "lead_admin",
        email: "admin@gridbot.test",
        password: "admin-password",
      }),
    });
    expect(adminReg.status).toBe(201);
    expect(adminReg.data.user.role).toBe("admin");
    const adminId = adminReg.data.user.id;

    // 4. Overview KPIs, funnel, milestones, storage (admins excluded from learner stats)
    const ovRes = await admin.req("/api/admin/overview");
    expect(ovRes.status).toBe(200);
    expect(ovRes.data.storage.dialect).toBe("sqlite");
    expect(ovRes.data.storage.mode).toBe("local-sqlite");
    expect(ovRes.data.kpis.totalUsers).toBe(1);
    expect(ovRes.data.kpis.adminUsers).toBe(1);
    expect(ovRes.data.kpis.totalLabEpisodes).toBe(25);
    expect(ovRes.data.kpis.totalSnapshots).toBe(1);
    expect(ovRes.data.kpis.predictionAttempts).toBe(2);
    expect(ovRes.data.kpis.predictionAccuracyPct).toBe(50);
    expect(ovRes.data.milestones.length).toBe(24);
    const rExploreMilestone = ovRes.data.milestones.find((m: { id: string }) => m.id === "r-explore");
    expect(rExploreMilestone.topWrongAnswer).toBe("To the big +10 goal");

    // 5. Users list contains ONLY learners (admins excluded)
    const allLearnersRes = await admin.req("/api/admin/users");
    expect(allLearnersRes.status).toBe(200);
    expect(allLearnersRes.data.users.length).toBe(1);
    expect(allLearnersRes.data.users[0].id).toBe(learnerId);
    expect(allLearnersRes.data.users[0].email).not.toBe("admin@gridbot.test");

    const searchRes = await admin.req("/api/admin/users?q=student1");
    expect(searchRes.status).toBe(200);
    expect(searchRes.data.users.length).toBe(1);
    expect(searchRes.data.users[0].doneTotal).toBe(2);
    expect(searchRes.data.users[0].totalEpisodes).toBe(25);

    const adminSearch = await admin.req("/api/admin/users?q=admin@gridbot.test");
    expect(adminSearch.data.users.length).toBe(0);

    // 6. Single user detail
    const detailRes = await admin.req(`/api/admin/users/${learnerId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.data.labStates.length).toBe(1);
    expect(detailRes.data.labStates[0].episodes).toBe(25);
    expect(detailRes.data.snapshots.length).toBe(1);
    expect(detailRes.data.progress.answer["c1-agent"]).toContain("robot is the agent");

    // 7. Experiments breakdown
    const expRes = await admin.req("/api/admin/experiments");
    expect(expRes.status).toBe(200);
    expect(expRes.data.experiments.length).toBe(8);
    const qTableExp = expRes.data.experiments.find((e: { id: string }) => e.id === "q-table");
    expect(qTableExp.totalEpisodes).toBe(25);
    expect(qTableExp.predictionCorrect).toBe(1);
    expect(qTableExp.predictionAttempts).toBe(1);

    // 8. Global snapshots explorer
    const snapRes = await admin.req("/api/admin/snapshots?experiment=q-table");
    expect(snapRes.status).toBe(200);
    expect(snapRes.data.snapshots.length).toBe(1);
    expect(snapRes.data.snapshots[0].name).toBe("My first starter run");

    // 9. Strict allowlist blocks promoting non-allowlisted users, direct DB role='admin', and admin-portal login
    const selfDemote = await admin.req(`/api/admin/users/${adminId}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role: "user" }),
    });
    expect(selfDemote.status).toBe(400);

    const blockedPromote = await admin.req(`/api/admin/users/${learnerId}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role: "admin" }),
    });
    expect(blockedPromote.status).toBe(403);

    // Non-allowlisted user posting to admin portal gets 403 and NO session cookie
    const nonAdminPortal = new CookieClient(baseUrl);
    const portalRes = await nonAdminPortal.req("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        identifier: "student1@gridbot.test",
        password: "password-123",
        portal: "admin",
      }),
    });
    expect(portalRes.status).toBe(403);
    expect(portalRes.headers.get("set-cookie")).toBeNull();

    // Even if DB row has role='admin', strict ADMIN_EMAILS still denies access
    await db.run("UPDATE users SET role = 'admin' WHERE id = ?", [learnerId]);
    expect((await learner.req("/api/admin/overview")).status).toBe(403);
    await db.run("UPDATE users SET role = 'user' WHERE id = ?", [learnerId]);

    // Verify overview reports strict allowlist metadata
    expect(ovRes.data.storage.adminAllowlistStrict).toBe(true);
    expect(ovRes.data.storage.adminAllowlistCount).toBe(1);

    // 10. CSV & JSON exports (only learners, admins excluded)
    const usersCsv = await admin.req("/api/admin/export/users.csv");
    expect(usersCsv.status).toBe(200);
    expect(usersCsv.headers.get("content-type")).toContain("text/csv");
    expect(usersCsv.data).toContain("student1@gridbot.test");
    expect(usersCsv.data).not.toContain("admin@gridbot.test");

    const milestonesCsv = await admin.req("/api/admin/export/milestones.csv");
    expect(milestonesCsv.status).toBe(200);
    expect(milestonesCsv.data).toContain("c1-agent");

    const predsCsv = await admin.req("/api/admin/export/predictions.csv");
    expect(predsCsv.status).toBe(200);
    expect(predsCsv.data).toContain("r-explore");

    const cohortJson = await admin.req("/api/admin/export/cohort.json");
    expect(cohortJson.status).toBe(200);
    expect(cohortJson.data.totalUsers).toBe(1);
    expect(cohortJson.data.snapshots.length).toBe(1);
  });
});
