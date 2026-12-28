import { z } from "zod";
import { f04Permissions } from "./employees.js";
import { inventoryPermissions } from "./inventory.js";

export const permissionSchema = z.enum([...f04Permissions, "product:read", "product:write", "product:sell-price:read",
  "product:purchase-price:read", "product:import", "product:export",
  "warehouse:read", "warehouse:write", "warehouse:archive", "warehouse:staff:manage", ...inventoryPermissions,
  "supplier:read", "supplier:write", "purchase:cost:read", "purchase:read", "purchase:create", "purchase:submit",
  "purchase:approve", "purchase:issue", "purchase:receive"]);
export type Permission = z.infer<typeof permissionSchema>;
