/**
 * This running copy of the server: who it is, and whether it should be given
 * traffic. Several copies may run at once.
 */
import crypto from "node:crypto";

export const INSTANCE_ID = process.env.RAILWAY_REPLICA_ID || crypto.randomUUID();
export const REGION = process.env.RAILWAY_REPLICA_REGION || null;
export const RELEASE = (process.env.RAILWAY_GIT_COMMIT_SHA || "").slice(0, 12) || null;
export const STARTED_AT = new Date();

const state = { draining: false, migrated: true };
export const isDraining = () => state.draining;
export const startDraining = () => { state.draining = true; };
export const schemaReady = () => state.migrated;
export const setSchemaReady = (ok) => { state.migrated = ok; };
