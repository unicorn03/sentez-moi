import crypto from 'node:crypto';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { Prisma } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { ApiError } from '../utils/apiError';
import { createOAuthChallengeParams } from '../utils/crypto.util';
import { signInternalJwt } from '../utils/jwt.util';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const ALLOWED_GOOGLE_ISSUERS = new Set([
  'https://accounts.google.com',
  'accounts.google.com',
]);

const oauthClient = new OAuth2Client(
  env.GOOGLE_CLIENT_ID,
  env.GOOGLE_CLIENT_SECRET,
  env.GOOGLE_REDIRECT_URI
);

export interface OAuthTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export interface AuthResult {
  accessToken: string;
  tokenType: 'Bearer';
  user: {
    id: string;
    email: string;
    fullName: string;
    avatarUrl: string | null;
    role: 'customer' | 'admin';
  };
}

function safeEqualString(a: string, b: string): boolean {
  if (!a || !b) {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function buildGoogleAuthUrl(): { authUrl: string; tx: OAuthTransaction } {
  const { state, nonce, codeVerifier, codeChallenge } = createOAuthChallengeParams();

  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', env.GOOGLE_REDIRECT_URI);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');

  return {
    authUrl: url.toString(),
    tx: { state, nonce, codeVerifier },
  };
}

async function verifyAndIssueSession(
  idToken: string,
  expectedNonce: string
): Promise<AuthResult> {
  let payload: TokenPayload | undefined;

  try {
    const ticket = await oauthClient.verifyIdToken({
      idToken,
      audience: env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch (err) {
    const message = err instanceof Error ? err.message.toLowerCase() : '';
    if (message.includes('too late') || message.includes('expired')) {
      throw new ApiError(401, 'ID_TOKEN_EXPIRED', 'Google ID Token sudah kedaluwarsa');
    }
    throw new ApiError(401, 'INVALID_ID_TOKEN', 'Google ID Token tidak valid');
  }

  if (!payload) {
    throw new ApiError(401, 'INVALID_ID_TOKEN', 'Payload Google ID Token kosong');
  }

  if (!payload.iss || !ALLOWED_GOOGLE_ISSUERS.has(payload.iss)) {
    throw new ApiError(401, 'INVALID_TOKEN_ISSUER', 'Issuer Google ID Token tidak valid');
  }

  if (payload.aud !== env.GOOGLE_CLIENT_ID) {
    throw new ApiError(401, 'INVALID_TOKEN_AUDIENCE', 'Audience Google ID Token tidak cocok');
  }

  if (payload.azp && payload.azp !== env.GOOGLE_CLIENT_ID) {
    throw new ApiError(401, 'INVALID_TOKEN_AZP', 'Authorized party (azp) token tidak cocok');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new ApiError(401, 'ID_TOKEN_EXPIRED', 'Google ID Token sudah kedaluwarsa');
  }

  if (!payload.sub || !payload.email || payload.email_verified !== true) {
    throw new ApiError(401, 'EMAIL_NOT_VERIFIED', 'Akun Google tidak memiliki email terverifikasi');
  }

  if (!payload.nonce || !safeEqualString(expectedNonce, payload.nonce)) {
    throw new ApiError(401, 'INVALID_OAUTH_NONCE', 'Parameter nonce tidak cocok atau tidak tersedia');
  }

  const safeFullName = (payload.name ?? payload.email).slice(0, 150);

  let user;
  try {
    user = await prisma.user.upsert({
      where: { googleSub: payload.sub },
      update: {
        email: payload.email,
        fullName: safeFullName,
        avatarUrl: payload.picture ?? null,
      },
      create: {
        googleSub: payload.sub,
        email: payload.email,
        fullName: safeFullName,
        avatarUrl: payload.picture ?? null,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        avatarUrl: true,
        role: true,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'EMAIL_CONFLICT', 'Email sudah terhubung dengan akun Google lain');
    }
    throw err;
  }

  const accessToken = signInternalJwt({
    sub: user.id,
    email: user.email,
    role: user.role,
  });

  return {
    accessToken,
    tokenType: 'Bearer',
    user,
  };
}

export async function handleGoogleCallback(params: {
  code: string;
  receivedState: string;
  tx: OAuthTransaction;
}): Promise<AuthResult> {
  if (!safeEqualString(params.tx.state, params.receivedState)) {
    throw new ApiError(401, 'INVALID_OAUTH_STATE', 'Parameter state tidak cocok (indikasi CSRF)');
  }

  let idToken: string | null | undefined;
  try {
    const tokenResponse = await oauthClient.getToken({
      code: params.code,
      codeVerifier: params.tx.codeVerifier,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
    });
    idToken = tokenResponse.tokens.id_token;
  } catch {
    throw new ApiError(
      401,
      'OAUTH_TOKEN_EXCHANGE_FAILED',
      'Gagal menukar authorization code dengan token Google'
    );
  }

  if (!idToken) {
    throw new ApiError(401, 'MISSING_ID_TOKEN', 'Google tidak mengembalikan ID Token');
  }

  return verifyAndIssueSession(idToken, params.tx.nonce);
}

export async function verifyGoogleIdTokenDirectly(params: {
  idToken: string;
  expectedNonce: string;
}): Promise<AuthResult> {
  return verifyAndIssueSession(params.idToken, params.expectedNonce);
}

export async function getUserProfileById(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      avatarUrl: true,
      role: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'Pengguna tidak ditemukan');
  }

  return user;
}
