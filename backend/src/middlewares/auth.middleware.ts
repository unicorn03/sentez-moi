import type { Request, Response, NextFunction } from 'express';
import { verifyInternalJwt } from '../utils/jwt.util';
import { ApiError } from '../utils/apiError';

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    next(new ApiError(401, 'MISSING_AUTH_HEADER', 'Header Authorization wajib disertakan'));
    return;
  }

  const parts = authHeader.split(' ');
  const scheme = parts[0];
  const token = parts[1];

  if (parts.length !== 2 || scheme !== 'Bearer' || !token) {
    next(new ApiError(401, 'INVALID_AUTH_FORMAT', 'Format Authorization harus Bearer <token>'));
    return;
  }

  try {
    req.user = verifyInternalJwt(token);
    next();
  } catch (err) {
    next(err);
  }
}
