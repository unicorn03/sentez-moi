import crypto from 'node:crypto';

export interface MidtransSignatureInput {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureSecretKey: string;
}

export interface OAuthChallengeParams {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
}

const SHA512_HEX_REGEX = /^[0-9a-f]{128}$/;

export function generateMidtransSignature({
  orderId,
  statusCode,
  grossAmount,
  signatureSecretKey,
}: MidtransSignatureInput): string {
  if (!orderId || !statusCode || !grossAmount || !signatureSecretKey) {
    throw new Error('Parameter perhitungan signature_key Midtrans tidak boleh kosong');
  }

  const payloadString = `${orderId}${statusCode}${grossAmount}${signatureSecretKey}`;
  return crypto.createHash('sha512').update(payloadString, 'utf8').digest('hex');
}

export function verifySignatureConstantTime(expectedHex: string, receivedHex: string): boolean {
  const normalizedExpected = expectedHex.trim().toLowerCase();
  const normalizedReceived = receivedHex.trim().toLowerCase();

  if (
    !SHA512_HEX_REGEX.test(normalizedExpected) ||
    !SHA512_HEX_REGEX.test(normalizedReceived)
  ) {
    return false;
  }

  const expectedBuf = Buffer.from(normalizedExpected, 'hex');
  const receivedBuf = Buffer.from(normalizedReceived, 'hex');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export function createOAuthChallengeParams(): OAuthChallengeParams {
  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');

  return {
    state,
    nonce,
    codeVerifier,
    codeChallenge,
  };
}
