/**
 * Backward-compatible entry point. SOC 2 and HIPAA now share the generic
 * compliance route handler in `routes/compliance.ts`.
 */
export { handleComplianceRoutes as handleSoc2Routes } from "./compliance.js";
