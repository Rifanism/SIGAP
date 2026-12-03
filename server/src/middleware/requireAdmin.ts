import type { NextFunction, Request, Response } from "express";
import { getAdminBySessionToken, parseSessionTokenFromCookie } from "../services/authService.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const requireAdmin = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const token = parseSessionTokenFromCookie(req.headers.cookie);
  const user = await getAdminBySessionToken(token);
  if (!user) {
    res.status(401).json({ error: "Akses ditolak. Login sebagai admin untuk mengelola data." });
    return;
  }
  res.locals.adminUser = user;
  next();
});
