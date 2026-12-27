import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type http from "node:http";
import { createApp } from "../server/app.ts";
import { createDatabase, type DbAdapter } from "../server/db.ts";
import { LabSession, createEmptyProgress } from "../shared/session.ts";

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
      if (pair.endsWith("=")) {
        this.cookie = "";
      } else {
        this.cookie = pair;
      }
    }
    const data = await res.json();
    return { status: res.status, data };
  }
}

describe("Backend auth, user isolation & persistent storage", () => {
  let db: DbAdapter;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
  });

  it("health check passes", async () => {
    const c = new CookieClient(baseUrl);
    const res = await c.req("/api/health");
    expect(res.status).toBe(200);
    expect(res.data.ok).toBe(true);
    expect(res.data.db).toBe("sqlite");
  });

  it("blocks unauthenticated access to protected endpoints", async () => {
    const c = new CookieClient(baseUrl);
    expect((await c.req("/api/auth/me")).status).toBe(401);
    expect((await c.req("/api/progress")).status).toBe(401);
    expect((await c.req("/api/lab")).status).toBe(401);
    expect((await c.req("/api/snapshots")).status).toBe(401);
  });

  it("registers, persists progress/lab/snapshots across logout & login from another client, and isolates users", async () => {
    const alice = new CookieClient(baseUrl);
    const reg = await alice.req("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username: "Alice_RL",
        email: "alice@example.com",
        password: "secret-password",
      }),
    });
    expect(reg.status).toBe(201);
    expect(reg.data.user.username).toBe("alice_rl");

    // Duplicate registration fails with 409
    const dup = await new CookieClient(baseUrl).req("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username: "alice_rl",
        email: "other@example.com",
        password: "secret-password",
      }),
    });
    expect(dup.status).toBe(409);

    // Save Alice's progress
    const progress = createEmptyProgress();
    progress.task["c1-agent"] = true;
    progress.done["c1-agent"] = true;
    progress.answer["c1-agent"] = "Robot is agent";
    progress.predict["r-learn"] = ["No. It only gets rewards and works out good moves from them.", true];
    progress.activeChapter = 3;

    const putProg = await alice.req("/api/progress", {
      method: "PUT",
      body: JSON.stringify({ progress }),
    });
    expect(putProg.status).toBe(200);

    // Train a LabSession and save both active lab state and a named snapshot
    const lab = new LabSession();
    lab.train(40);
    const serialized = lab.serialize(true);
    const putLab = await alice.req("/api/lab/r-learn", {
      method: "PUT",
      body: JSON.stringify({ state: serialized }),
    });
    expect(putLab.status).toBe(200);

    const postSnap = await alice.req("/api/snapshots", {
      method: "POST",
      body: JSON.stringify({
        name: "Starter 40 eps",
        experimentKey: "r-learn",
        state: serialized,
      }),
    });
    expect(postSnap.status).toBe(201);
    const snapId = postSnap.data.snapshot.id;

    // Register a second user Bob and verify Bob does NOT see Alice's data
    const bob = new CookieClient(baseUrl);
    await bob.req("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        username: "bob",
        email: "bob@example.com",
        password: "bob-password",
      }),
    });
    const bobProg = await bob.req("/api/progress");
    expect(bobProg.data.progress.done).toEqual({});
    const bobLab = await bob.req("/api/lab");
    expect(bobLab.data.states).toEqual({});
    const bobSnapList = await bob.req("/api/snapshots");
    expect(bobSnapList.data.snapshots).toEqual([]);
    const bobSnapGet = await bob.req(`/api/snapshots/${snapId}`);
    expect(bobSnapGet.status).toBe(404);

    // Alice logs out -> session invalidated
    await alice.req("/api/auth/logout", { method: "POST" });
    expect((await alice.req("/api/auth/me")).status).toBe(401);

    // Wrong password rejected
    const badLogin = await new CookieClient(baseUrl).req("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "alice@example.com", password: "wrong" }),
    });
    expect(badLogin.status).toBe(401);

    // Alice logs in from a brand-new device/client using email
    const aliceDevice2 = new CookieClient(baseUrl);
    const login2 = await aliceDevice2.req("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "alice@example.com", password: "secret-password" }),
    });
    expect(login2.status).toBe(200);

    const fetchedProg = await aliceDevice2.req("/api/progress");
    expect(fetchedProg.data.progress.done["c1-agent"]).toBe(true);
    expect(fetchedProg.data.progress.answer["c1-agent"]).toBe("Robot is agent");
    expect(fetchedProg.data.progress.activeChapter).toBe(3);

    const fetchedLab = await aliceDevice2.req("/api/lab");
    expect(fetchedLab.data.states["r-learn"].returns.length).toBe(40);
    expect(fetchedLab.data.states["r-learn"].Q).toEqual(serialized.Q);

    const fetchedSnap = await aliceDevice2.req(`/api/snapshots/${snapId}`);
    expect(fetchedSnap.status).toBe(200);
    expect(fetchedSnap.data.snapshot.state.Q).toEqual(serialized.Q);

    // Delete snapshot
    const delSnap = await aliceDevice2.req(`/api/snapshots/${snapId}`, { method: "DELETE" });
    expect(delSnap.status).toBe(200);
    expect((await aliceDevice2.req(`/api/snapshots/${snapId}`)).status).toBe(404);

    // Reset progress clears progress & lab states for Alice
    const resetRes = await aliceDevice2.req("/api/progress/reset", { method: "POST" });
    expect(resetRes.status).toBe(200);
    expect((await aliceDevice2.req("/api/progress")).data.progress.done).toEqual({});
    expect((await aliceDevice2.req("/api/lab")).data.states).toEqual({});
  });
});
