import type { NextFunction, Request, Response } from "express";
import { getAdminBySessionToken, parseSessionTokenFromCookie } from "../services/authService.js";

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = parseSessionTokenFromCookie(req.headers.cookie);
  const user = getAdminBySessionToken(token);
  if (!user) {
    res.status(401).json({ error: "Akses ditolak. Login sebagai admin untuk mengelola data." });
    return;
  }
  res.locals.adminUser = user;
  next();
}
