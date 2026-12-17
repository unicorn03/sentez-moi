import type { Request, Response, NextFunction, CookieOptions } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { ApiError } from '../utils/apiError';
import { createOAuthChallengeParams } from '../utils/crypto.util';
import {
  buildGoogleAuthUrl,
  handleGoogleCallback,
  verifyGoogleIdTokenDirectly,
  getUserProfileById,
} from '../services/auth.service';

const OAUTH_TX_COOKIE = 'oauth_tx';
const OAUTH_NONCE_COOKIE = 'oauth_nonce';
const OAUTH_COOKIE_TTL_MS = 10 * 60 * 1000; // 10 menit

const oauthTxSchema = z.object({
  state: z.string().min(1),
  nonce: z.string().min(1),
  codeVerifier: z.string().min(1),
});

const baseCookieOptions: CookieOptions = {
  httpOnly: true,
  signed: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/api/auth',
};

export function initiateGoogleLogin(_req: Request, res: Response): void {
  const { authUrl, tx } = buildGoogleAuthUrl();

  res.cookie(OAUTH_TX_COOKIE, JSON.stringify(tx), {
    ...baseCookieOptions,
    maxAge: OAUTH_COOKIE_TTL_MS,
  });

  res.redirect(authUrl);
}

export async function googleCallback(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawTxCookie: unknown = req.signedCookies?.[OAUTH_TX_COOKIE];
    res.clearCookie(OAUTH_TX_COOKIE, baseCookieOptions);

    if (typeof req.query.error === 'string') {
      throw new ApiError(401, 'OAUTH_DENIED', `Autentikasi Google ditolak: ${req.query.error}`);
    }

    const code = req.query.code;
    const state = req.query.state;
    if (typeof code !== 'string' || typeof state !== 'string' || !code || !state) {
      throw new ApiError(401, 'INVALID_CALLBACK_PARAMS', 'Parameter code atau state tidak valid');
    }

    if (typeof rawTxCookie !== 'string') {
      throw new ApiError(
        401,
        'INVALID_OAUTH_STATE',
        'Sesi transaksi OAuth tidak ditemukan, rusak, atau sudah kedaluwarsa'
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawTxCookie);
    } catch {
      throw new ApiError(401, 'INVALID_OAUTH_STATE', 'Format sesi transaksi OAuth rusak');
    }

    const txResult = oauthTxSchema.safeParse(parsedJson);
    if (!txResult.success) {
      throw new ApiError(401, 'INVALID_OAUTH_STATE', 'Data sesi transaksi OAuth tidak lengkap');
    }

    const result = await handleGoogleCallback({
      code,
      receivedState: state,
      tx: txResult.data,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export function issueNonceChallenge(_req: Request, res: Response): void {
  const { nonce } = createOAuthChallengeParams();

  res.cookie(OAUTH_NONCE_COOKIE, nonce, {
    ...baseCookieOptions,
    maxAge: OAUTH_COOKIE_TTL_MS,
  });

  res.status(200).json({
    success: true,
    data: {
      nonce,
      expiresInSeconds: OAUTH_COOKIE_TTL_MS / 1000,
    },
  });
}

export async function verifyGoogleIdToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawNonceCookie: unknown = req.signedCookies?.[OAUTH_NONCE_COOKIE];
    res.clearCookie(OAUTH_NONCE_COOKIE, baseCookieOptions);

    if (typeof rawNonceCookie !== 'string' || !rawNonceCookie) {
      throw new ApiError(
        401,
        'INVALID_OAUTH_NONCE',
        'Challenge nonce server tidak ditemukan, rusak, atau sudah digunakan'
      );
    }

    const body = req.body as { id_token: string };
    const result = await verifyGoogleIdTokenDirectly({
      idToken: body.id_token,
      expectedNonce: rawNonceCookie,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function getCurrentUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Pengguna belum terautentikasi');
    }
    const profile = await getUserProfileById(req.user.sub);
    res.status(200).json({
      success: true,
      data: profile,
    });
  } catch (err) {
    next(err);
  }
}
