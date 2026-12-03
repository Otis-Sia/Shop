import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  type ListObjectsV2CommandOutput,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const endpoint =
    process.env.R2_ENDPOINT ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const accessKeyId = process.env.R2_ACCESS_KEY_ID || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY || '';
  const bucketName = process.env.R2_BUCKET_NAME || '';
  const publicUrl = (process.env.R2_PUBLIC_URL || 'https://media.shop.cepine.com').replace(/\/+$/, '');

  if (!endpoint) {
    throw new Error('R2_ENDPOINT or R2_ACCOUNT_ID environment variable is not defined.');
  }
  if (!bucketName) {
    throw new Error('R2_BUCKET_NAME environment variable is not defined.');
  }
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('R2_ACCESS_KEY_ID or R2_SECRET_ACCESS_KEY environment variable is not defined.');
  }

  return {
    endpoint,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicUrl,
  };
}

function getStorageClient() {
  const { endpoint, accessKeyId, secretAccessKey } = getR2Config();

  return new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export function getPublicFileUrl(key: string): string {
  const { publicUrl } = getR2Config();
  const normalizedKey = key.replace(/^\/+/, '');
  return `${publicUrl}/${normalizedKey}`;
}

export async function generatePresignedUploadUrl(fileName: string, fileType: string) {
  const { bucketName } = getR2Config();
  const client = getStorageClient();
  const normalizedKey = fileName.replace(/^\/+/, '');

  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: normalizedKey,
    ContentType: fileType,
  });

  const signedUrl = await getSignedUrl(client, command, { expiresIn: 60 });

  return {
    signedUrl,
    fileUrl: getPublicFileUrl(normalizedKey),
  };
}

export async function deleteFileFromStorage(fileUrl: string) {
  const { bucketName, publicUrl } = getR2Config();
  const client = getStorageClient();

  try {
    const urlObj = new URL(fileUrl);
    const expectedHost = new URL(publicUrl).hostname.toLowerCase();

    if (urlObj.hostname.toLowerCase() !== expectedHost) {
      return;
    }

    const key = decodeURIComponent(urlObj.pathname.replace(/^\/+/, ''));
    if (!key) return;

    const delCmd = new DeleteObjectCommand({
      Bucket: bucketName,
      Key: key,
    });

    await client.send(delCmd);
  } catch (error) {
    console.error(`Failed to delete R2 file ${fileUrl}:`, error);
  }
}

export async function listAllStorageFiles(): Promise<string[]> {
  const { bucketName } = getR2Config();
  const client = getStorageClient();

  const files: string[] = [];
  let isTruncated = true;
  let continuationToken: string | undefined = undefined;

  while (isTruncated) {
    const listCmd: ListObjectsV2Command = new ListObjectsV2Command({
      Bucket: bucketName,
      ContinuationToken: continuationToken,
    });
    const response: ListObjectsV2CommandOutput = await client.send(listCmd);

    if (response.Contents) {
      response.Contents.forEach((item) => {
        if (item.Key) {
          files.push(getPublicFileUrl(item.Key));
        }
      });
    }

    isTruncated = response.IsTruncated ?? false;
    continuationToken = response.NextContinuationToken;
  }

  return files;
}

// Backwards-compatible aliases
export const deleteFileFromS3 = deleteFileFromStorage;
export const listAllS3Files = listAllStorageFiles;
