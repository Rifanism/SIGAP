import crypto from "node:crypto";
import { getDb } from "../db/database.js";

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

export function authenticateAdmin(username: string, password: string): { token: string; user: AdminUser } | null {
  const db = getDb();
  const cleanUser = username.trim();
  if (!cleanUser || !password) return null;

  const row = db
    .prepare("SELECT id, username, password_hash, salt FROM admin_users WHERE username = ?")
    .get(cleanUser) as { id: number; username: string; password_hash: string; salt: string } | undefined;

  if (!row || !verifyPassword(password, row.salt, row.password_hash)) {
    return null;
  }

  // Prune expired sessions opportunistically
  db.prepare("DELETE FROM admin_sessions WHERE expires_at <= datetime('now')").run();

  const token = crypto.randomBytes(32).toString("hex");
  db.prepare(
    `INSERT INTO admin_sessions (token, user_id, expires_at)
     VALUES (?, ?, datetime('now', '+' || ? || ' seconds'))`,
  ).run(token, row.id, SESSION_TTL_SECONDS);

  return {
    token,
    user: { id: row.id, username: row.username },
  };
}

export function getAdminBySessionToken(token: string | null): AdminUser | null {
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.username
       FROM admin_sessions s
       JOIN admin_users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > datetime('now')`,
    )
    .get(token) as AdminUser | undefined;

  return row ?? null;
}

export function revokeSessionToken(token: string | null): void {
  if (!token) return;
  const db = getDb();
  db.prepare("DELETE FROM admin_sessions WHERE token = ?").run(token);
}

export function changeAdminPassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
): { ok: boolean; error?: string } {
  if (!newPassword || newPassword.length < 6) {
    return { ok: false, error: "Password baru minimal 6 karakter." };
  }
  const db = getDb();
  const row = db
    .prepare("SELECT id, password_hash, salt FROM admin_users WHERE id = ?")
    .get(userId) as { id: number; password_hash: string; salt: string } | undefined;

  if (!row || !verifyPassword(currentPassword, row.salt, row.password_hash)) {
    return { ok: false, error: "Password saat ini tidak sesuai." };
  }

  const { salt, hash } = hashPassword(newPassword);
  db.prepare("UPDATE admin_users SET password_hash = ?, salt = ? WHERE id = ?").run(hash, salt, userId);
  return { ok: true };
}
