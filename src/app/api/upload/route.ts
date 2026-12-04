import { NextResponse } from 'next/server';
import {
  generatePresignedUploadUrl,
  deleteFileFromStorage,
  verifyUploadToken,
  uploadBufferToStorage,
  getPublicFileUrl,
} from '@/lib/s3';
import { verifyIdToken } from '@/lib/firebase-auth-edge';

export const dynamic = 'force-dynamic';

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function isSafeStorageKey(key: string): boolean {
  if (!key || key.startsWith('/')) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('\0')) return false;
  return true;
}

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const token = authHeader.split('Bearer ')[1];
    try {
      await verifyIdToken(token);
    } catch (authError) {
      console.error('Token verification failed:', authError);
      return NextResponse.json({ error: 'Unauthorized - Invalid Token' }, { status: 401 });
    }

    const { fileName, fileType } = await request.json();

    if (!fileName || !fileType) {
      return NextResponse.json(
        { error: 'Missing fileName or fileType' },
        { status: 400 }
      );
    }

    if (!ALLOWED_IMAGE_TYPES.includes(fileType)) {
      return NextResponse.json(
        { error: 'Invalid file type. Only JPEG, PNG, and WEBP images are allowed.' },
        { status: 400 }
      );
    }

    // Sanitize filename and generate a unique key to avoid collisions
    const safeFileName = String(fileName)
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueFileName = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}-${safeFileName}`;

    const requestOrigin = new URL(request.url).origin;
    const { signedUrl, fileUrl } = await generatePresignedUploadUrl(
      uniqueFileName,
      fileType,
      requestOrigin
    );

    return NextResponse.json({ signedUrl, fileUrl });
  } catch (error) {
    console.error('Error generating pre-signed URL:', error);
    return NextResponse.json(
      {
        error: 'Failed to generate upload URL',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key') || '';
    const fileType = searchParams.get('type') || '';
    const expStr = searchParams.get('exp') || '';
    const sig = searchParams.get('sig') || '';

    if (!isSafeStorageKey(key)) {
      return NextResponse.json({ error: 'Invalid storage key' }, { status: 400 });
    }

    if (!ALLOWED_IMAGE_TYPES.includes(fileType)) {
      return NextResponse.json(
        { error: 'Invalid file type. Only JPEG, PNG, and WEBP images are allowed.' },
        { status: 400 }
      );
    }

    const expNum = Number(expStr);
    if (!sig || !Number.isFinite(expNum)) {
      return NextResponse.json({ error: 'Invalid or missing upload signature' }, { status: 401 });
    }

    const isValid = await verifyUploadToken(key, fileType, expNum, sig);
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid or expired upload signature' }, { status: 401 });
    }

    const body = await request.arrayBuffer();
    if (body.byteLength === 0) {
      return NextResponse.json({ error: 'Empty upload body' }, { status: 400 });
    }
    if (body.byteLength > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'File exceeds maximum 25 MB limit' }, { status: 413 });
    }

    await uploadBufferToStorage(key, body, fileType);

    return NextResponse.json({ fileUrl: getPublicFileUrl(key) }, { status: 200 });
  } catch (error) {
    console.error('Error uploading R2 file:', error);
    return NextResponse.json(
      {
        error: 'Failed to upload file',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const token = authHeader.split('Bearer ')[1];

    try {
      await verifyIdToken(token);
    } catch (authError) {
      console.error('Invalid token:', authError);
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { fileUrls } = await request.json();
    if (!fileUrls || !Array.isArray(fileUrls)) {
      return NextResponse.json({ error: 'Missing or invalid fileUrls array' }, { status: 400 });
    }

    await Promise.all(fileUrls.map((url: string) => deleteFileFromStorage(url)));

    return NextResponse.json({ message: 'Files deleted successfully' });
  } catch (error) {
    console.error('Error deleting R2 files:', error);
    return NextResponse.json({ error: 'Failed to delete files' }, { status: 500 });
  }
}
