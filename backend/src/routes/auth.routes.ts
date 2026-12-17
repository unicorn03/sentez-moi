import { Router } from 'express';
import { z } from 'zod';
import { validateBody } from '../middlewares/validate.middleware';
import { requireAuth } from '../middlewares/auth.middleware';
import {
  initiateGoogleLogin,
  googleCallback,
  issueNonceChallenge,
  verifyGoogleIdToken,
  getCurrentUser,
} from '../controllers/auth.controller';

const verifyIdTokenSchema = z.object({
  id_token: z.string().min(1, 'id_token wajib diisi'),
});

export const authRouter = Router();

authRouter.get('/google', initiateGoogleLogin);
authRouter.get('/google/callback', googleCallback);
authRouter.get('/challenge', issueNonceChallenge);
authRouter.post('/google/verify', validateBody(verifyIdTokenSchema), verifyGoogleIdToken);
authRouter.get('/me', requireAuth, getCurrentUser);
