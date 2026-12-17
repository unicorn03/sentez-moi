import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { ApiError } from './apiError';

export interface InternalJwtPayload {
  sub: string;
  email: string;
  role: 'customer' | 'admin';
}

const JWT_ALGORITHM = 'HS256' as const;
const JWT_ISSUER = 'sentez-moi-api';
const JWT_AUDIENCE = 'sentez-moi-client';

export function signInternalJwt(payload: InternalJwtPayload): string {
  const options: SignOptions = {
    algorithm: JWT_ALGORITHM,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  };

  return jwt.sign(payload, env.JWT_SECRET, options);
}

export function verifyInternalJwt(token: string): InternalJwtPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.email !== 'string' ||
      (decoded.role !== 'customer' && decoded.role !== 'admin')
    ) {
      throw new ApiError(401, 'INVALID_TOKEN_CLAIMS', 'Klaim JWT sesi internal tidak valid');
    }

    return {
      sub: decoded.sub,
      email: decoded.email,
      role: decoded.role,
    };
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError(401, 'UNAUTHORIZED_TOKEN', 'Token sesi tidak valid atau sudah kedaluwarsa');
  }
}
