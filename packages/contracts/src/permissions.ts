import { z } from "zod";
import { f04Permissions } from "./employees.js";

export const permissionSchema = z.enum([...f04Permissions, "product:read", "product:write", "product:sell-price:read",
  "product:purchase-price:read", "product:import", "product:export"]);
export type Permission = z.infer<typeof permissionSchema>;
