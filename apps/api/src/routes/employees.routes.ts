// Employees: addresses and who may call them.
import { schema } from "@uswah/db";
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { employeeController } from "../controllers/employees.controller.js";
import { Status } from "../models/employees.model.js";

export function employeeRoutes(db: Db) {
  const router = Router();
  const controller = employeeController(db);

  router.get("/orgs/:orgId/projects/:projectId/employees", requireRole(db, "viewer"), controller.listEmployees);
  router.post("/orgs/:orgId/projects/:projectId/employees", requireRole(db, "member"), controller.createEmployee);
  router.get("/orgs/:orgId/employees/:id", requireRole(db, "viewer"), controller.getEmployee);
  router.patch("/orgs/:orgId/employees/:id", requireRole(db, "member"), controller.updateEmployee);
  // Lifecycle: draft → pending_approval → active ⇄ paused; active or paused → fired → active.
  const transitions: { action: string; role: "member" | "admin"; from: Status[]; set: () => Partial<typeof schema.aiEmployees.$inferInsert> }[] = [
    { action: "submit-for-approval", role: "member", from: ["draft"], set: () => ({ status: "pending_approval" }) },
    { action: "hire", role: "admin", from: ["pending_approval"], set: () => ({ status: "active", hiredAt: new Date() }) },
    { action: "pause", role: "member", from: ["active"], set: () => ({ status: "paused", pausedAt: new Date() }) },
    { action: "resume", role: "member", from: ["paused"], set: () => ({ status: "active", pausedAt: null }) },
    { action: "fire", role: "admin", from: ["active", "paused"], set: () => ({ status: "fired", firedAt: new Date(), pausedAt: null }) },
    { action: "rehire", role: "admin", from: ["fired"], set: () => ({ status: "active", firedAt: null, hiredAt: new Date(), managerId: null }) },
  ];
  for (const { action, role, from, set } of transitions) {
    router.post(`/orgs/:orgId/employees/:id/${action}`, requireRole(db, role), controller.changeStatus(action, from, set));
  }

  return router;
}
