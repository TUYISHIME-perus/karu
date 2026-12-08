import { useRef, useState } from 'react';
import { Camera, Eye, X } from 'lucide-react';
import { PhotoLightboxModal } from './PhotoLightboxModal';

interface PhotoUploadFieldProps {
  label: string;
  value: string;
  onChange: (dataUrlOrPath: string) => void;
  required?: boolean;
  disabled?: boolean;
  helperText?: string;
  maxDim?: number;
  aspectPreview?: 'square' | 'landscape';
  preserveQuality?: boolean;
}

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|avif|bmp|svg)$/i;

const DIRECT_PRESERVE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/svg+xml',
]);
const SMALL_DIRECT_PRESERVE_BYTES = 220 * 1024;
const VECTOR_OR_ANIMATED_TYPES = new Set(['image/svg+xml', 'image/gif']);

function readFileAsOriginalDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

function resizeImageToDataUrl(
  file: File,
  maxDim = 960,
  quality = 0.86,
  preferPngForAlpha = false
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Unable to process image in browser.'));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const webpData = canvas.toDataURL('image/webp', quality);
        if (webpData.startsWith('data:image/webp')) {
          resolve(webpData);
          return;
        }
        const fallbackType =
          preferPngForAlpha && file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(fallbackType, quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function PhotoUploadField({
  label,
  value,
  onChange,
  required = false,
  disabled = false,
  helperText,
  maxDim = 960,
  aspectPreview = 'square',
  preserveQuality = false,
}: PhotoUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [processing, setProcessing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalError(null);
    const hasImageMime = file.type.startsWith('image/');
    const hasImageExt = IMAGE_EXTENSION_RE.test(file.name || '');
    if (!hasImageMime && !hasImageExt) {
      setLocalError('Please select a JPG, PNG, WebP, or GIF photo.');
      return;
    }
    setProcessing(true);
    try {
      const normalizedType = file.type.toLowerCase();
      let dataUrl: string;
      if (
        DIRECT_PRESERVE_TYPES.has(normalizedType) &&
        (VECTOR_OR_ANIMATED_TYPES.has(normalizedType) || file.size <= SMALL_DIRECT_PRESERVE_BYTES)
      ) {
        dataUrl = await readFileAsOriginalDataUrl(file);
      } else if (preserveQuality) {
        const effectiveMaxDim = maxDim !== 960 ? maxDim : 1600;
        dataUrl = await resizeImageToDataUrl(file, effectiveMaxDim, 0.88, true);
      } else {
        dataUrl = await resizeImageToDataUrl(file, maxDim, 0.84, false);
      }
      onChange(dataUrl);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to process photo.');
    } finally {
      setProcessing(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-medium text-stone-700">
        {label} {required && <span className="text-red-700">*</span>}
      </label>

      <div className="flex items-center gap-3 p-2.5 border border-stone-300 rounded-md bg-[#FAF9F6]">
        {value ? (
          <button
            type="button"
            onClick={() => setViewerOpen(true)}
            title={`View ${label}`}
            aria-label={`View ${label}`}
            className={`${
              aspectPreview === 'landscape' ? 'w-24 h-14' : 'w-14 h-14'
            } group relative rounded-md border border-stone-200 bg-white overflow-hidden flex items-center justify-center shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40`}
          >
            <img
              src={value}
              alt={label}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-105"
            />
            <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
              <Eye className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow" />
            </span>
          </button>
        ) : (
          <div
            className={`${
              aspectPreview === 'landscape' ? 'w-24 h-14' : 'w-14 h-14'
            } rounded-md border border-stone-200 bg-white overflow-hidden flex items-center justify-center shrink-0`}
          >
            <Camera className="w-5 h-5 text-stone-400" />
          </div>
        )}

        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={processing || disabled}
              onClick={() => inputRef.current?.click()}
              className="px-3 py-1.5 text-xs font-medium text-[#14532D] bg-white border border-stone-300 hover:bg-stone-50 disabled:opacity-60 rounded cursor-pointer whitespace-nowrap"
            >
              {processing ? 'Processing...' : value ? 'Change Photo' : 'Upload Photo'}
            </button>
            {value && (
              <>
                <button
                  type="button"
                  onClick={() => setViewerOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 hover:bg-stone-50 rounded cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>View</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChange('')}
                  aria-label={`Remove ${label}`}
                  className="p-1 text-stone-500 hover:text-red-700 rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
          <p className="text-[11px] text-stone-500 truncate">
            {helperText || 'JPG or PNG portrait photo'}
          </p>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>

      {localError && <p className="text-xs text-red-700">{localError}</p>}

      {viewerOpen && value && (
        <PhotoLightboxModal
          photo={{ src: value, title: label, subtitle: helperText }}
          onClose={() => setViewerOpen(false)}
        />
      )}
    </div>
  );
}
