import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMpesaPhoneNumber,
  getDarajaBaseUrl,
  getDarajaTimestamp,
  generateDarajaPassword,
  getDarajaAccessToken,
  initiateSTKPush,
  querySTKStatus,
  registerC2BUrls,
  _resetDarajaTokenCache,
} from '../src/lib/api/daraja';

describe('M-Pesa Daraja Gateway Unit Tests', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    _resetDarajaTokenCache();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  describe('Phone Number Normalization', () => {
    it('should format 07XXXXXXXX to 2547XXXXXXXX', () => {
      assert.equal(formatMpesaPhoneNumber('0712345678'), '254712345678');
    });

    it('should format 01XXXXXXXX to 2541XXXXXXXX', () => {
      assert.equal(formatMpesaPhoneNumber('0112345678'), '254112345678');
    });

    it('should format +2547XXXXXXXX to 2547XXXXXXXX', () => {
      assert.equal(formatMpesaPhoneNumber('+254712345678'), '254712345678');
    });

    it('should leave 2547XXXXXXXX unchanged', () => {
      assert.equal(formatMpesaPhoneNumber('254712345678'), '254712345678');
    });

    it('should format 9-digit 7XXXXXXXX to 2547XXXXXXXX', () => {
      assert.equal(formatMpesaPhoneNumber('712345678'), '254712345678');
    });

    it('should format 9-digit 1XXXXXXXX to 2541XXXXXXXX', () => {
      assert.equal(formatMpesaPhoneNumber('112345678'), '254112345678');
    });

    it('should clean non-numeric characters and whitespace', () => {
      assert.equal(formatMpesaPhoneNumber('0712 345 678'), '254712345678');
      assert.equal(formatMpesaPhoneNumber('0712-345-678'), '254712345678');
    });

    it('should return empty string for empty input', () => {
      assert.equal(formatMpesaPhoneNumber(''), '');
    });
  });

  describe('Base URL & Configuration', () => {
    it('should default to sandbox URL when DARAJA_ENV is not production', () => {
      delete process.env.DARAJA_ENV;
      assert.equal(getDarajaBaseUrl(), 'https://sandbox.safaricom.co.ke');

      process.env.DARAJA_ENV = 'sandbox';
      assert.equal(getDarajaBaseUrl(), 'https://sandbox.safaricom.co.ke');
    });

    it('should return production URL when DARAJA_ENV is production', () => {
      process.env.DARAJA_ENV = 'production';
      assert.equal(getDarajaBaseUrl(), 'https://api.safaricom.co.ke');
    });

    it('should generate valid 14-character timestamp', () => {
      const ts = getDarajaTimestamp();
      assert.match(ts, /^\d{14}$/);
    });

    it('should generate matching base64 password', () => {
      const shortCode = '174379';
      const passkey = 'bfb279f9aa9bdbcf158e97dd71a467cd2e0c893059b10f78e6b72ada1ed2c919';
      const timestamp = '20261022120000';
      const expected = Buffer.from(`${shortCode}${passkey}${timestamp}`).toString('base64');

      assert.equal(generateDarajaPassword(shortCode, passkey, timestamp), expected);
    });
  });

  describe('OAuth Token Generation & Caching', () => {
    it('should request token with Basic auth and cache response', async () => {
      process.env.DARAJA_CONSUMER_KEY = 'test_consumer_key';
      process.env.DARAJA_CONSUMER_SECRET = 'test_consumer_secret';

      let callCount = 0;
      let capturedAuth = '';

      globalThis.fetch = (async (url: string, options: any) => {
        if (url.includes('/oauth/v1/generate')) {
          callCount++;
          capturedAuth = options?.headers?.Authorization || '';
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              access_token: 'mock_access_token_daraja_123',
              expires_in: '3599',
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'Not Found' };
      }) as any;

      const token1 = await getDarajaAccessToken();
      assert.equal(token1, 'mock_access_token_daraja_123');
      assert.equal(callCount, 1);
      assert(capturedAuth.startsWith('Basic '));

      // Second call should return cached token without triggering fetch
      const token2 = await getDarajaAccessToken();
      assert.equal(token2, 'mock_access_token_daraja_123');
      assert.equal(callCount, 1);
    });

    it('should throw descriptive error when credentials are not configured', async () => {
      delete process.env.DARAJA_CONSUMER_KEY;
      delete process.env.DARAJA_CONSUMER_SECRET;

      await assert.rejects(
        async () => await getDarajaAccessToken(),
        /Daraja credentials missing/
      );
    });

    it('should handle non-JSON error from Safaricom gracefully', async () => {
      process.env.DARAJA_CONSUMER_KEY = 'bad_key';
      process.env.DARAJA_CONSUMER_SECRET = 'bad_secret';

      globalThis.fetch = (async () => ({
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        text: async () => '<html><body>Bad Gateway</body></html>',
      })) as any;

      await assert.rejects(
        async () => await getDarajaAccessToken(),
        /Daraja OAuth authentication failed/
      );
    });
  });

  describe('Lipa Na M-Pesa Online (STK Push)', () => {
    it('should initiate Paybill STK push with correct parameters', async () => {
      process.env.DARAJA_CONSUMER_KEY = 'test_key';
      process.env.DARAJA_CONSUMER_SECRET = 'test_secret';
      process.env.DARAJA_BUSINESS_SHORTCODE = '174379';
      process.env.DARAJA_PASSKEY = 'test_passkey';

      let capturedPayload: any = null;

      globalThis.fetch = (async (url: string, options: any) => {
        if (url.includes('/oauth/v1/generate')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ access_token: 'valid_token' }),
          };
        }
        if (url.includes('/mpesa/stkpush/v1/processrequest')) {
          capturedPayload = JSON.parse(options.body);
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              MerchantRequestID: '29115-34620561-1',
              CheckoutRequestID: 'ws_CO_191220261025537581',
              ResponseCode: '0',
              ResponseDescription: 'Success. Request accepted for processing',
              CustomerMessage: 'Success. Request accepted for processing',
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      }) as any;

      const res = await initiateSTKPush({
        phoneNumber: '0712345678',
        amount: 1500,
        accountReference: 'CHK123456',
        transactionDesc: 'Payment',
      });

      assert.equal(res.ResponseCode, '0');
      assert.equal(res.CheckoutRequestID, 'ws_CO_191220261025537581');
      assert.equal(capturedPayload.BusinessShortCode, '174379');
      assert.equal(capturedPayload.PartyB, '174379');
      assert.equal(capturedPayload.TransactionType, 'CustomerPayBillOnline');
      assert.equal(capturedPayload.PartyA, '254712345678');
      assert.equal(capturedPayload.Amount, 1500);
    });

    it('should support Buy Goods Till configuration with PartyB override', async () => {
      process.env.DARAJA_CONSUMER_KEY = 'test_key';
      process.env.DARAJA_CONSUMER_SECRET = 'test_secret';
      process.env.DARAJA_BUSINESS_SHORTCODE = '174379';
      process.env.DARAJA_PASSKEY = 'test_passkey';
      process.env.DARAJA_TRANSACTION_TYPE = 'CustomerBuyGoodsOnline';
      process.env.DARAJA_PARTY_B = '543210';

      let capturedPayload: any = null;

      globalThis.fetch = (async (url: string, options: any) => {
        if (url.includes('/oauth/v1/generate')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ access_token: 'valid_token' }),
          };
        }
        if (url.includes('/mpesa/stkpush/v1/processrequest')) {
          capturedPayload = JSON.parse(options.body);
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              MerchantRequestID: '29115-34620561-2',
              CheckoutRequestID: 'ws_CO_191220261025537582',
              ResponseCode: '0',
              ResponseDescription: 'Success. Request accepted for processing',
              CustomerMessage: 'Success. Request accepted for processing',
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      }) as any;

      const res = await initiateSTKPush({
        phoneNumber: '0799887766',
        amount: 250,
        accountReference: 'ORDER456',
      });

      assert.equal(res.ResponseCode, '0');
      assert.equal(capturedPayload.TransactionType, 'CustomerBuyGoodsOnline');
      assert.equal(capturedPayload.PartyB, '543210');
      assert.equal(capturedPayload.PartyA, '254799887766');
    });

    it('should throw error when Daraja rejects STK Push', async () => {
      process.env.DARAJA_CONSUMER_KEY = 'test_key';
      process.env.DARAJA_CONSUMER_SECRET = 'test_secret';
      process.env.DARAJA_BUSINESS_SHORTCODE = '174379';
      process.env.DARAJA_PASSKEY = 'test_passkey';

      globalThis.fetch = (async (url: string) => {
        if (url.includes('/oauth/v1/generate')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ access_token: 'valid_token' }),
          };
        }
        if (url.includes('/mpesa/stkpush/v1/processrequest')) {
          return {
            ok: false,
            status: 400,
            text: async () => JSON.stringify({
              ResponseCode: '1',
              ResponseDescription: 'The initiator information is invalid.',
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      }) as any;

      await assert.rejects(
        async () => await initiateSTKPush({
          phoneNumber: '0712345678',
          amount: 50,
          accountReference: 'CHK789',
        }),
        /The initiator information is invalid/
      );
    });
  });

  describe('STK Push Query & C2B Registration', () => {
    it('should query STK Push status successfully', async () => {
      process.env.DARAJA_CONSUMER_KEY = 'test_key';
      process.env.DARAJA_CONSUMER_SECRET = 'test_secret';
      process.env.DARAJA_BUSINESS_SHORTCODE = '174379';
      process.env.DARAJA_PASSKEY = 'test_passkey';

      let capturedPayload: any = null;

      globalThis.fetch = (async (url: string, options: any) => {
        if (url.includes('/oauth/v1/generate')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ access_token: 'valid_token' }),
          };
        }
        if (url.includes('/mpesa/stkpushquery/v1/query')) {
          capturedPayload = JSON.parse(options.body);
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              ResponseCode: '0',
              ResponseDescription: 'The service request has been accepted successfully',
              MerchantRequestID: '29115-34620561-1',
              CheckoutRequestID: 'ws_CO_query_test',
              ResultCode: '0',
              ResultDesc: 'The service request is processed successfully.',
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      }) as any;

      const res = await querySTKStatus('ws_CO_query_test');
      assert.equal(res.ResultCode, '0');
      assert.equal(capturedPayload.CheckoutRequestID, 'ws_CO_query_test');
    });

    it('should register C2B URLs with Daraja', async () => {
      process.env.DARAJA_CONSUMER_KEY = 'test_key';
      process.env.DARAJA_CONSUMER_SECRET = 'test_secret';
      process.env.DARAJA_BUSINESS_SHORTCODE = '600610';

      let capturedPayload: any = null;

      globalThis.fetch = (async (url: string, options: any) => {
        if (url.includes('/oauth/v1/generate')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ access_token: 'valid_token' }),
          };
        }
        if (url.includes('/mpesa/c2b/v1/registerurl')) {
          capturedPayload = JSON.parse(options.body);
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              OriginatorConversationID: 'mock_originator_123',
              ConversationID: 'mock_conv_123',
              ResponseDescription: 'success',
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      }) as any;

      const res = await registerC2BUrls({
        confirmationUrl: 'https://juj4.cepine.com/api/mpesa/c2b/confirmation',
        validationUrl: 'https://juj4.cepine.com/api/mpesa/c2b/validation',
      });

      assert.equal(res.ResponseDescription, 'success');
      assert.equal(capturedPayload.ShortCode, '600610');
      assert.equal(capturedPayload.ConfirmationURL, 'https://juj4.cepine.com/api/mpesa/c2b/confirmation');
      assert.equal(capturedPayload.ValidationURL, 'https://juj4.cepine.com/api/mpesa/c2b/validation');
    });
  });
});
