// Test tokens, made at run time so no token-shaped string is ever in the repository (ADR 0002,
// section 2: CI fails on one).
import { randomBytes } from "node:crypto";

export const newToken = (type: "dc" | "dev"): string => ["cbp", type, randomBytes(32).toString("base64url")].join("_");
export const USER_CODE = "BCDF-GHJK";
export const ORIGIN = "https://player.example.test";
export const PAGE = `${ORIGIN}/pair`;
/** Two accounts' stable ids (schema/pairing-api/v1). */
export const ANN_ID = "0b7e4c52-9a1d-4f3e-8c60-2d5a7b91e4f0";
export const BOB_ID = "c4f19d3a-62b8-4e07-b5a1-93e0d7c2481f";
