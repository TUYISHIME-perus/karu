import { Camera, ExternalLink, X } from 'lucide-react';
import { formatDateShort } from '../lib/api';
import type { HomeMediaSettings } from '../types/school';
import { FallbackImage } from './FallbackImage';

interface CampusGalleryModalProps {
  open: boolean;
  homeMedia?: HomeMediaSettings | null;
  onClose: () => void;
}

export function CampusGalleryModal({ open, homeMedia, onClose }: CampusGalleryModalProps) {
  if (!open) return null;

  const media: HomeMediaSettings = {
    logoImageUrl: homeMedia?.logoImageUrl || '',
    heroImageUrl: homeMedia?.heroImageUrl || '',
    primaryImageUrl: homeMedia?.primaryImageUrl || '',
    humanitiesImageUrl: homeMedia?.humanitiesImageUrl || '',
    libraryImageUrl: homeMedia?.libraryImageUrl || '',
    morePhotosUrl: homeMedia?.morePhotosUrl || '',
    morePhotosLabel: homeMedia?.morePhotosLabel || 'View More Campus Photos',
    galleryEnabledForVisitors: true,
    galleryPhotos: homeMedia?.galleryPhotos ?? [],
  };

  const featuredCampusPhotos = [
    {
      id: 'featured-hero',
      title: 'Main Campus Courtyard',
      caption: 'Groupe Scolaire Karuganda hillside classrooms and central courtyard.',
      imageUrl: media.heroImageUrl,
    },
    {
      id: 'featured-primary',
      title: 'Nursery & Primary Division',
      caption: 'Early childhood (N1–N3) and Primary (P1–P6) learning spaces.',
      imageUrl: media.primaryImageUrl,
    },
    {
      id: 'featured-humanities',
      title: 'Humanity & Politics (Stream 2)',
      caption: 'Senior S4–S6 seminars in History, Political Thought, Economics & Geography.',
      imageUrl: media.humanitiesImageUrl,
    },
    {
      id: 'featured-library',
      title: 'School Library & Study Hall',
      caption: 'Supervised afternoon reading and national exam preparation hall.',
      imageUrl: media.libraryImageUrl,
    },
  ].filter((photo) => Boolean(photo.imageUrl));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="GS Karuganda Campus Photo Gallery"
    >
      <div className="bg-white border border-stone-200 rounded-lg max-w-5xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-md bg-[#14532D]/10 text-[#14532D] flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                Campus Photography
              </p>
              <h3 className="font-serif text-xl font-semibold text-[#1C1917] truncate">
                GS Karuganda Home &amp; Campus Uploads
              </h3>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {media.morePhotosUrl && (
              <a
                href={media.morePhotosUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap"
              >
                <span>{media.morePhotosLabel}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close photo gallery"
              className="p-1.5 text-stone-500 hover:text-stone-900 rounded-md hover:bg-stone-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {media.galleryPhotos.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                Campus Gallery Highlights ({media.galleryPhotos.length})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {media.galleryPhotos.map((photo) => (
                  <figure
                    key={photo.id}
                    className="bg-[#FAF9F6] border border-stone-200 rounded-lg overflow-hidden flex flex-col"
                  >
                    <div className="aspect-[16/10] bg-[#F2F0EB] overflow-hidden">
                      <FallbackImage
                        src={photo.imageUrl}
                        alt={photo.title}
                        fallbackLabel={photo.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <figcaption className="p-3.5 space-y-1">
                      <p className="text-sm font-semibold text-[#1C1917]">{photo.title}</p>
                      {photo.caption && (
                        <p className="text-xs text-stone-600 leading-relaxed">{photo.caption}</p>
                      )}
                      <p className="text-[11px] text-stone-400">
                        {photo.editedAt
                          ? `Updated ${formatDateShort(photo.editedAt)}`
                          : `Posted ${formatDateShort(photo.uploadedAt)}`}
                      </p>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}

          {featuredCampusPhotos.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                Featured Homepage Photographs ({featuredCampusPhotos.length})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {featuredCampusPhotos.map((photo) => (
                  <figure
                    key={photo.id}
                    className="bg-[#FAF9F6] border border-stone-200 rounded-lg overflow-hidden flex flex-col"
                  >
                    <div className="aspect-[16/10] bg-[#F2F0EB] overflow-hidden">
                      <FallbackImage
                        src={photo.imageUrl}
                        alt={photo.title}
                        fallbackLabel={photo.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <figcaption className="p-3.5 space-y-1">
                      <p className="text-sm font-semibold text-[#1C1917]">{photo.title}</p>
                      <p className="text-xs text-stone-600 leading-relaxed">{photo.caption}</p>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}

          {featuredCampusPhotos.length === 0 && media.galleryPhotos.length === 0 && (
            <div className="p-8 text-center border border-stone-200 rounded-lg bg-[#FAF9F6] text-sm text-stone-600">
              No campus photographs have been uploaded by GS Karuganda Administration yet.
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-stone-200 bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-3 text-xs text-stone-600">
          <span>
            All photographs uploaded or edited by GS Karuganda Administration appear here live for
            every visitor, parent, teacher, and administrator.
          </span>
          <div className="flex items-center gap-3">
            {media.morePhotosUrl && (
              <a
                href={media.morePhotosUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-[#14532D] hover:underline"
              >
                <span>{media.morePhotosLabel}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 font-medium text-white bg-[#14532D] rounded-md hover:bg-[#114224] cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
