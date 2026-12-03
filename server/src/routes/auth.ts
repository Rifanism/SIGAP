import { Router } from "express";
import { requireAdmin } from "../middleware/requireAdmin.js";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  authenticateAdmin,
  changeAdminPassword,
  checkLoginRateLimit,
  clearLoginAttempts,
  getAdminBySessionToken,
  parseSessionTokenFromCookie,
  recordFailedLogin,
  revokeSessionToken,
} from "../services/authService.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();

function isHttpsRequest(req: import("express").Request): boolean {
  return req.secure || req.headers["x-forwarded-proto"] === "https";
}

function formatSessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

router.get(
  "/me",
  asyncHandler(async (req, res) => {
    const token = parseSessionTokenFromCookie(req.headers.cookie);
    const user = await getAdminBySessionToken(token);
    if (!user) {
      res.json({ authenticated: false, user: null });
      return;
    }
    res.json({ authenticated: true, user: { username: user.username } });
  }),
);

router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const limit = checkLoginRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Terlalu banyak percobaan login. Coba lagi dalam ${limit.retryAfterSec} detik.`,
      });
      return;
    }

    const { username, password } = req.body ?? {};
    if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password) {
      res.status(400).json({ error: "Username dan password wajib diisi." });
      return;
    }

    const result = await authenticateAdmin(username, password);
    if (!result) {
      recordFailedLogin(ip);
      res.status(401).json({ error: "Username atau password salah." });
      return;
    }

    clearLoginAttempts(ip);
    res.setHeader(
      "Set-Cookie",
      formatSessionCookie(result.token, SESSION_TTL_SECONDS, isHttpsRequest(req)),
    );
    res.json({ authenticated: true, user: { username: result.user.username } });
  }),
);

router.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const token = parseSessionTokenFromCookie(req.headers.cookie);
    await revokeSessionToken(token);
    res.setHeader("Set-Cookie", formatSessionCookie("", 0, isHttpsRequest(req)));
    res.json({ authenticated: false });
  }),
);

router.post(
  "/change-password",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const adminUser = res.locals.adminUser as { id: number; username: string };
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== "string" || typeof newPassword !== "string") {
      res.status(400).json({ error: "Password lama dan password baru wajib diisi." });
      return;
    }
    const result = await changeAdminPassword(adminUser.id, currentPassword, newPassword);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ updated: true });
  }),
);

export default router;
