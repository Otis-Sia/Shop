'use client';

import { useState } from 'react';
import { Upload, FileUp, CheckCircle2, XCircle } from 'lucide-react';
import { auth } from '@/lib/firebase';

interface S3UploaderProps {
  onUploadSuccess?: (url: string) => void;
  label?: string;
  className?: string;
}

export default function S3Uploader({ onUploadSuccess, label = 'Upload File', className = '' }: S3UploaderProps) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setFile(e.target.files[0]);
      setError(null);
      setUploadedUrl(null);
    }
  };

  const handleUpload = async () => {
    if (!file) return;

    setUploading(true);
    setError(null);

    try {
      const user = auth.currentUser;
      if (!user) throw new Error('User not logged in');
      const token = await user.getIdToken();

      // 1. Get the pre-signed URL from our API route
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          fileName: file.name,
          fileType: file.type,
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => null);
        throw new Error(errData?.error || 'Failed to get pre-signed URL. Check your Cloudflare R2 storage configuration.');
      }

      const { signedUrl, fileUrl } = await response.json();

      // 2. Upload the file directly to Cloudflare R2 using the pre-signed URL
      const uploadResponse = await fetch(signedUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': file.type,
        },
        body: file,
      });

      if (!uploadResponse.ok) {
        const uploadErr = await uploadResponse.json().catch(() => null);
        throw new Error(uploadErr?.error || 'Failed to upload file to storage.');
      }

      // 3. Success! Set the uploaded URL
      setUploadedUrl(fileUrl);
      if (onUploadSuccess) {
        onUploadSuccess(fileUrl);
      }
    } catch (err: any) {
      setError(err.message || 'An error occurred during upload.');
    } finally {
      setUploading(false);
      setFile(null); // Clear the file selection on finish (optional)
    }
  };

  return (
    <div className={`p-6 border rounded-xl bg-surface-container shadow-[4px_4px_0px_0px_var(--color-on-surface)] border-2 border-on-surface w-full ${className}`}>
      <h2 className="text-xl font-bold font-headline-md uppercase tracking-tight mb-4 flex items-center gap-2 text-on-surface">
        <Upload className="w-5 h-5" />
        {label}
      </h2>

      <div className="mb-4">
        <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-gray-300 rounded-lg cursor-pointer hover:bg-gray-50 transition-colors">
          <div className="flex flex-col items-center justify-center pt-5 pb-6">
            <FileUp className="w-8 h-8 mb-3 text-gray-400" />
            <p className="mb-2 text-sm text-gray-500">
              <span className="font-semibold">Click to upload</span> or drag and drop
            </p>
            {file && (
              <p className="text-xs text-blue-600 font-medium">Selected: {file.name}</p>
            )}
          </div>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleFileChange}
            disabled={uploading}
          />
        </label>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-lg flex items-start gap-2 text-sm">
          <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {uploadedUrl && (
        <div className="mb-4 p-3 bg-green-50 text-green-700 rounded-lg text-sm">
          <div className="flex items-center gap-2 mb-2 font-medium">
            <CheckCircle2 className="w-5 h-5" />
            Upload Successful!
          </div>
          <a
            href={uploadedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 hover:underline break-all"
          >
            {uploadedUrl}
          </a>
        </div>
      )}

      <button
        type="button"
        onClick={handleUpload}
        disabled={!file || uploading}
        className="w-full py-3 px-4 bg-primary-container hover:bg-on-surface text-on-surface hover:text-surface disabled:bg-surface-container disabled:text-on-surface/50 disabled:cursor-not-allowed font-bold uppercase tracking-widest border-2 border-on-surface shadow-[4px_4px_0px_0px_var(--color-on-surface)] hover:translate-y-[2px] hover:translate-x-[2px] hover:shadow-[2px_2px_0px_0px_var(--color-on-surface)] transition-all flex items-center justify-center gap-2 mt-2"
      >
        {uploading ? (
          <>
            <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
            Uploading...
          </>
        ) : (
          'Upload File'
        )}
      </button>
    </div>
  );
}
