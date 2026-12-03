import crypto from "node:crypto";
import { getPool } from "../db/database.js";

export const SESSION_COOKIE_NAME = "sigap_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface AdminUser {
  id: number;
  username: string;
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 5 * 60 * 1000;

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    return { allowed: true };
  }
  if (entry.count >= MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

export function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearLoginAttempts(ip: string): void {
  loginAttempts.delete(ip);
}

export function hashPassword(password: string, salt = crypto.randomBytes(16).toString("hex")): { salt: string; hash: string } {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const computed = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHash, "hex");
    if (computed.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(computed, expectedBuf);
  } catch {
    return false;
  }
}

export function parseSessionTokenFromCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
      return val || null;
    }
  }
  return null;
}

export async function authenticateAdmin(
  username: string,
  password: string,
): Promise<{ token: string; user: AdminUser } | null> {
  const pool = getPool();
  const cleanUser = username.trim();
  if (!cleanUser || !password) return null;

  const userRes = await pool.query<{ id: number; username: string; password_hash: string; salt: string }>(
    "SELECT id, username, password_hash, salt FROM admin_users WHERE username = $1",
    [cleanUser],
  );
  const row = userRes.rows[0];

  if (!row || !verifyPassword(password, row.salt, row.password_hash)) {
    return null;
  }

  await pool.query("DELETE FROM admin_sessions WHERE expires_at <= NOW()");

  const token = crypto.randomBytes(32).toString("hex");
  await pool.query(
    `INSERT INTO admin_sessions (token, user_id, expires_at)
     VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 second'))`,
    [token, row.id, SESSION_TTL_SECONDS],
  );

  return {
    token,
    user: { id: row.id, username: row.username },
  };
}

export async function getAdminBySessionToken(token: string | null): Promise<AdminUser | null> {
  if (!token) return null;
  const pool = getPool();
  const res = await pool.query<AdminUser>(
    `SELECT u.id, u.username
     FROM admin_sessions s
     JOIN admin_users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > NOW()`,
    [token],
  );

  return res.rows[0] ?? null;
}

export async function revokeSessionToken(token: string | null): Promise<void> {
  if (!token) return;
  const pool = getPool();
  await pool.query("DELETE FROM admin_sessions WHERE token = $1", [token]);
}

export async function changeAdminPassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!newPassword || newPassword.length < 6) {
    return { ok: false, error: "Password baru minimal 6 karakter." };
  }
  const pool = getPool();
  const userRes = await pool.query<{ id: number; password_hash: string; salt: string }>(
    "SELECT id, password_hash, salt FROM admin_users WHERE id = $1",
    [userId],
  );
  const row = userRes.rows[0];

  if (!row || !verifyPassword(currentPassword, row.salt, row.password_hash)) {
    return { ok: false, error: "Password saat ini tidak sesuai." };
  }

  const { salt, hash } = hashPassword(newPassword);
  await pool.query("UPDATE admin_users SET password_hash = $1, salt = $2 WHERE id = $3", [hash, salt, userId]);
  return { ok: true };
}
