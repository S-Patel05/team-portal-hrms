/**
 * Tour progress against Postgres: stored per person, resumes at the saved step, one row per tour,
 * private to its owner, refused in "view as", unknown tours refused, and reset forgets only the
 * actor's own rows.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let svc: typeof import("./service");
let ivy: Actor;
let morgan: Actor;

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  ivy = await actorFor((await makeEmployee({ name: "Ivy Tour" })).id);
  morgan = await actorFor((await makeEmployee({ role: "super_admin", name: "Morgan Tour" })).id);
});
afterAll(() => t?.drop());

describe("tour progress", () => {
  it("starts empty, saves and resumes per person", async () => {
    expect(await svc.getMyTourProgress(ivy)).toEqual({});
    await svc.saveMyTourProgress(ivy, { tourId: "basics", status: "active", step: 2 });
    await svc.saveMyTourProgress(ivy, { tourId: "basics", status: "paused", step: 4 });
    const mine = await svc.getMyTourProgress(ivy);
    expect(mine.basics).toMatchObject({ status: "paused", step: 4 });
    expect(Object.keys(mine)).toEqual(["basics"]);
    // Nobody else sees it.
    expect(await svc.getMyTourProgress(morgan)).toEqual({});
  });

  it("marks a tour done and keeps other tours apart", async () => {
    await svc.saveMyTourProgress(ivy, { tourId: "basics", status: "done", step: 10 });
    await svc.saveMyTourProgress(ivy, { tourId: "page-finance", status: "dismissed", step: 0 });
    const mine = await svc.getMyTourProgress(ivy);
    expect(mine.basics.status).toBe("done");
    expect(mine["page-finance"].status).toBe("dismissed");
  });

  it("refuses unknown tours and clamps the step", async () => {
    await expect(svc.saveMyTourProgress(ivy, { tourId: "made-up", status: "done", step: 1 })).rejects.toThrow(/does not exist/);
    await svc.saveMyTourProgress(morgan, { tourId: "money", status: "paused", step: 9999 });
    expect((await svc.getMyTourProgress(morgan)).money.step).toBe(200);
  });

  it("never writes in view-as", async () => {
    const viewing: Actor = { ...ivy, readOnly: true, impersonator: { employeeId: morgan.employeeId, name: morgan.name } };
    await expect(svc.saveMyTourProgress(viewing, { tourId: "workday", status: "active", step: 0 })).rejects.toThrow();
    await expect(svc.resetMyTours(viewing)).rejects.toThrow();
    expect((await svc.getMyTourProgress(ivy)).workday).toBeUndefined();
  });

  it("reset forgets only the actor's tours", async () => {
    await svc.resetMyTours(ivy);
    expect(await svc.getMyTourProgress(ivy)).toEqual({});
    expect((await svc.getMyTourProgress(morgan)).money).toBeDefined();
  });
});
