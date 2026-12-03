import { NextResponse } from 'next/server';
import { generatePresignedUploadUrl, deleteFileFromStorage } from '@/lib/s3';
import { verifyIdToken } from '@/lib/firebase-auth-edge';

export const dynamic = 'force-dynamic';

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

    // Strict MIME type validation
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(fileType)) {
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

    // Get the pre-signed URL and final file URL
    const { signedUrl, fileUrl } = await generatePresignedUploadUrl(
      uniqueFileName,
      fileType
    );

    return NextResponse.json({ signedUrl, fileUrl });
  } catch (error) {
    console.error('Error generating pre-signed URL:', error);
    return NextResponse.json(
      { error: 'Failed to generate upload URL' },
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
