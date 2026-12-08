import { useEffect, useState } from 'react';
import { Download, X, ZoomIn, ZoomOut } from 'lucide-react';

export interface PreviewPhotoState {
  src: string;
  title: string;
  subtitle?: string;
}

interface PhotoLightboxModalProps {
  photo: PreviewPhotoState | null;
  onClose: () => void;
}

export function PhotoLightboxModal({ photo, onClose }: PhotoLightboxModalProps) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setZoomed(false);
  }, [photo?.src]);

  useEffect(() => {
    if (!photo) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photo, onClose]);

  if (!photo || !photo.src) return null;

  const safeFilename =
    photo.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'gs-karuganda-photo';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={photo.title}
      onClick={onClose}
    >
      <div
        className="relative bg-white border border-stone-200 rounded-lg shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="px-5 py-3.5 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-serif text-base font-semibold text-[#1C1917] truncate">
              {photo.title}
            </h3>
            {photo.subtitle && (
              <p className="text-xs text-stone-500 truncate mt-0.5">{photo.subtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setZoomed((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-100 cursor-pointer"
              title={zoomed ? 'Fit to screen' : 'Zoom in'}
            >
              {zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
              <span>{zoomed ? 'Fit' : 'Zoom'}</span>
            </button>
            <a
              href={photo.src}
              download={safeFilename}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#14532D]/5 hover:bg-[#14532D]/15 rounded-md"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close photo viewer"
              className="p-1.5 text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 rounded-md cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Image viewport */}
        <div
          className={`flex-1 bg-stone-950/95 p-4 flex items-center justify-center ${
            zoomed ? 'overflow-auto' : 'overflow-hidden'
          }`}
        >
          <img
            src={photo.src}
            alt={photo.title}
            referrerPolicy="no-referrer"
            onClick={() => setZoomed((prev) => !prev)}
            className={
              zoomed
                ? 'max-w-none max-h-none cursor-zoom-out rounded shadow-lg bg-white'
                : 'max-w-full max-h-[74vh] w-auto h-auto object-contain cursor-zoom-in rounded shadow-lg bg-white'
            }
          />
        </div>
      </div>
    </div>
  );
}
