import type { InternalJwtPayload } from '../utils/jwt.util';

declare global {
  namespace Express {
    interface Request {
      user?: InternalJwtPayload;
    }
  }
}
