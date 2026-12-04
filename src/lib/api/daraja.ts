/**
 * Safaricom Daraja API Client Helper
 * Supports Lipa Na M-Pesa Online (STK Push), Status Query, C2B URL Registration, and OAuth Token Management.
 */

let cachedToken: string | null = null;
let tokenExpiresAt: number = 0;

export const getDarajaBaseUrl = (): string => {
  const env = process.env.DARAJA_ENV || 'sandbox';
  return env.toLowerCase() === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';
};

/**
 * Reset token cache (useful for testing and key rotations)
 */
export function _resetDarajaTokenCache(): void {
  cachedToken = null;
  tokenExpiresAt = 0;
}

/**
 * Format Kenyan phone number to international 254XXXXXXXXX format
 */
export function formatMpesaPhoneNumber(phone: string): string {
  if (!phone) return '';
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.startsWith('0')) {
    cleaned = '254' + cleaned.substring(1);
  } else if (cleaned.startsWith('254')) {
    // already starts with country code
  } else if (cleaned.startsWith('7') || cleaned.startsWith('1')) {
    cleaned = '254' + cleaned;
  }
  return cleaned;
}

/**
 * Generate formatted timestamp in East Africa Time (UTC+3): YYYYMMDDHHmmss
 * Safaricom Daraja validates timestamps against EAT regardless of server/Worker UTC timezone.
 */
export function getDarajaTimestamp(now: Date = new Date()): string {
  const eatMs = now.getTime() + 3 * 60 * 60 * 1000;
  const date = new Date(eatMs);
  const pad = (n: number) => (n < 10 ? '0' + n : n.toString());
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

/**
 * Generate base64 password for STK Push: base64.encode(BusinessShortCode + Passkey + Timestamp)
 */
export function generateDarajaPassword(shortCode: string, passkey: string, timestamp: string): string {
  const raw = `${shortCode}${passkey}${timestamp}`;
  return Buffer.from(raw).toString('base64');
}

/**
 * Helper to safely extract JSON or plain text from fetch response
 */
async function parseResponseBody(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { rawResponse: text };
  }
}

/**
 * Get OAuth Bearer Token from Daraja API with in-memory caching
 */
export async function getDarajaAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && tokenExpiresAt > now + 60000) {
    return cachedToken;
  }

  const consumerKey = process.env.DARAJA_CONSUMER_KEY;
  const consumerSecret = process.env.DARAJA_CONSUMER_SECRET;

  if (!consumerKey || !consumerSecret) {
    throw new Error('Daraja credentials missing. Please set DARAJA_CONSUMER_KEY and DARAJA_CONSUMER_SECRET.');
  }

  const authHeader = 'Basic ' + Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
  const baseUrl = getDarajaBaseUrl();

  const res = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    method: 'GET',
    headers: {
      Authorization: authHeader,
      Accept: 'application/json',
    },
  });

  const data = await parseResponseBody(res);

  if (!res.ok || !data.access_token) {
    const errorMsg = data.errorMessage || data.rawResponse || res.statusText || 'Authentication failed';
    console.error('Daraja OAuth failed:', res.status, errorMsg);
    throw new Error(`Daraja OAuth authentication failed: ${errorMsg}`);
  }

  const accessToken: string = data.access_token;
  cachedToken = accessToken;
  const expiresInSec = parseInt(data.expires_in || '3599', 10);
  tokenExpiresAt = now + expiresInSec * 1000;

  return accessToken;
}

export interface STKPushParams {
  phoneNumber: string;
  amount: number;
  accountReference: string;
  transactionDesc?: string;
  callbackUrl?: string;
  transactionType?: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline';
  partyB?: string;
  businessShortCode?: string;
}

export interface STKPushResponse {
  MerchantRequestID: string;
  CheckoutRequestID: string;
  ResponseCode: string;
  ResponseDescription: string;
  CustomerMessage: string;
}

/**
 * Initiate Lipa Na M-Pesa Online (STK Push)
 * Supports both Paybill ('CustomerPayBillOnline') and Buy Goods Till ('CustomerBuyGoodsOnline')
 */
export async function initiateSTKPush({
  phoneNumber,
  amount,
  accountReference,
  transactionDesc = 'Online Payment',
  callbackUrl,
  transactionType,
  partyB,
  businessShortCode,
}: STKPushParams): Promise<STKPushResponse> {
  const token = await getDarajaAccessToken();
  const baseUrl = getDarajaBaseUrl();

  const shortCode = businessShortCode || process.env.DARAJA_BUSINESS_SHORTCODE || '174379';
  const passkey = process.env.DARAJA_PASSKEY;

  if (!passkey) {
    throw new Error('Daraja Passkey missing. Please set DARAJA_PASSKEY.');
  }

  const resolvedTxType: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline' =
    transactionType ||
    (process.env.DARAJA_TRANSACTION_TYPE as 'CustomerBuyGoodsOnline' | 'CustomerPayBillOnline') ||
    'CustomerPayBillOnline';

  // For Buy Goods Till, PartyB is typically the Till Number, whereas shortCode is Store / Head Office.
  // For Paybill, PartyB is identical to BusinessShortCode.
  const resolvedPartyB = partyB || process.env.DARAJA_PARTY_B || shortCode;

  const timestamp = getDarajaTimestamp();
  const password = generateDarajaPassword(shortCode, passkey, timestamp);
  const formattedPhone = formatMpesaPhoneNumber(phoneNumber);
  const roundAmount = Math.max(1, Math.round(amount));

  // Build callback URL with optional secret token for verification
  const secret = process.env.DARAJA_CALLBACK_SECRET;
  const appBase = (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    'https://juj4.cepine.com'
  ).replace(/\/+$/, '');
  const baseCallback = callbackUrl || process.env.DARAJA_CALLBACK_URL || `${appBase}/api/mpesa/callback`;
  let resolvedCallback = baseCallback;
  if (secret) {
    try {
      const cbUrl = new URL(baseCallback);
      if (!cbUrl.searchParams.has('secret')) {
        cbUrl.searchParams.set('secret', secret);
      }
      resolvedCallback = cbUrl.toString();
    } catch {
      resolvedCallback = `${baseCallback}${baseCallback.includes('?') ? '&' : '?'}secret=${encodeURIComponent(secret)}`;
    }
  }

  const payload = {
    BusinessShortCode: shortCode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: resolvedTxType,
    Amount: roundAmount,
    PartyA: formattedPhone,
    PartyB: resolvedPartyB,
    PhoneNumber: formattedPhone,
    CallBackURL: resolvedCallback,
    AccountReference: accountReference.substring(0, 12),
    TransactionDesc: transactionDesc.substring(0, 13),
  };

  const res = await fetch(`${baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await parseResponseBody(res);
  if (!res.ok || data.ResponseCode !== '0') {
    const errorMsg = data.errorMessage || data.ResponseDescription || data.rawResponse || 'STK Push request failed';
    console.error('Daraja STK Push Error:', res.status, errorMsg);
    throw new Error(errorMsg);
  }

  return data as STKPushResponse;
}

export interface STKQueryResponse {
  ResponseCode: string;
  ResponseDescription: string;
  MerchantRequestID: string;
  CheckoutRequestID: string;
  ResultCode: string; // "0" for success, "1032" for cancelled by user, etc.
  ResultDesc: string;
}

/**
 * Query STK Push transaction status
 */
export async function querySTKStatus(
  checkoutRequestId: string,
  businessShortCode?: string
): Promise<STKQueryResponse> {
  const token = await getDarajaAccessToken();
  const baseUrl = getDarajaBaseUrl();

  const shortCode = businessShortCode || process.env.DARAJA_BUSINESS_SHORTCODE || '174379';
  const passkey = process.env.DARAJA_PASSKEY;

  if (!passkey) {
    throw new Error('Daraja Passkey missing. Please set DARAJA_PASSKEY.');
  }

  const timestamp = getDarajaTimestamp();
  const password = generateDarajaPassword(shortCode, passkey, timestamp);

  const payload = {
    BusinessShortCode: shortCode,
    Password: password,
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId,
  };

  const res = await fetch(`${baseUrl}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await parseResponseBody(res);
  return data as STKQueryResponse;
}

export interface C2BRegisterParams {
  shortCode?: string;
  responseType?: 'Completed' | 'Cancelled';
  confirmationUrl: string;
  validationUrl: string;
}

export interface C2BRegisterResponse {
  OriginatorConversationID?: string;
  ConversationID?: string;
  ResponseDescription: string;
  ResponseCode?: string;
}

/**
 * Register C2B Confirmation & Validation URLs with Safaricom Daraja
 */
export async function registerC2BUrls({
  shortCode,
  responseType = 'Completed',
  confirmationUrl,
  validationUrl,
}: C2BRegisterParams): Promise<C2BRegisterResponse> {
  const token = await getDarajaAccessToken();
  const baseUrl = getDarajaBaseUrl();

  const businessShortCode = shortCode || process.env.DARAJA_BUSINESS_SHORTCODE || '174379';

  const payload = {
    ShortCode: businessShortCode,
    ResponseType: responseType,
    ConfirmationURL: confirmationUrl,
    ValidationURL: validationUrl,
  };

  const res = await fetch(`${baseUrl}/mpesa/c2b/v1/registerurl`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await parseResponseBody(res);
  if (!res.ok) {
    const errorMsg = data.errorMessage || data.ResponseDescription || data.rawResponse || 'C2B URL registration failed';
    console.error('Daraja C2B Register Error:', res.status, errorMsg);
    throw new Error(errorMsg);
  }

  return data as C2BRegisterResponse;
}
