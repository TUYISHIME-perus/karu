import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import type {
  AdmissionApplication,
  Announcement,
  AttendanceRecord,
  ChatDirectoryPerson,
  ClassDeliberationDeduction,
  DeliberationVerdict,
  DirectConversation,
  FeePayment,
  FriendRequest,
  GalleryPhoto,
  GradeRecord,
  HomeMediaSettings,
  PublicOverviewResponse,
  SchoolClass,
  SchoolCombination,
  SchoolContactEntry,
  SchoolContactsSettings,
  Student,
  StudentDisciplineDeduction,
  StudentNewsItem,
  TuitionOverviewItem,
  UserProfile,
} from '../types/school';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

export const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'elietuyishime92@gmail.com',
  'elietuyishime01@gmail.com',
]);

const MAX_DATA_URL_LENGTH = 720_000;
const SLOT_MEDIA_IDS = {
  logoImageUrl: 'slot_logo',
  heroImageUrl: 'slot_hero',
  primaryImageUrl: 'slot_primary',
  humanitiesImageUrl: 'slot_humanities',
  libraryImageUrl: 'slot_library',
} as const;

type MediaKind = 'logo' | 'hero' | 'primary' | 'humanities' | 'library' | 'gallery';

interface CloudGalleryMetaItem {
  id: string;
  title: string;
  caption: string;
  mediaId: string;
  uploadedAt: string;
  editedAt: string;
  visibleToVisitors: boolean;
}

interface CloudPublicSiteDoc {
  schoolName: string;
  motto: string;
  location: string;
  stats: {
    enrolledStudents: number;
    nationalPassRate: string;
    educatorsCount: number;
    classesCount: number;
  };
  homeMediaMeta: {
    logoMediaId: string;
    heroMediaId: string;
    primaryMediaId: string;
    humanitiesMediaId: string;
    libraryMediaId: string;
    morePhotosUrl: string;
    morePhotosLabel: string;
    galleryEnabledForVisitors: boolean;
  };
  galleryItems: CloudGalleryMetaItem[];
  announcements: Announcement[];
  tuitionOverview: TuitionOverviewItem[];
  contacts: SchoolContactsSettings;
  classes: SchoolClass[];
  combinations: SchoolCombination[];
  updatedByUid: string;
  updatedByEmail: string;
  updatedAt?: Timestamp | string;
}

interface CloudPublicMediaDoc {
  id: string;
  kind: MediaKind;
  title: string;
  caption: string;
  dataUrl: string;
  visibleToVisitors: boolean;
  uploadedByUid: string;
  updatedAt?: Timestamp | string;
}

export interface CloudPublicSnapshot {
  overview: PublicOverviewResponse;
  updatedAtMs: number;
  updatedByEmail: string;
}

function clampString(val: unknown, maxLen: number): string {
  const str = typeof val === 'string' ? val.trim() : '';
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function sanitizeId(raw: unknown, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 110);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

export async function isAuthorizedCloudAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  const normalizedEmail = (user.email || '').trim().toLowerCase();
  if (BOOTSTRAPPED_ADMIN_EMAILS.has(normalizedEmail)) {
    return true;
  }
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission')) {
      return false;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

async function blobToCompressedDataUrl(blob: Blob, maxChars = MAX_DATA_URL_LENGTH): Promise<string> {
  const originalDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image data.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
  return compressDataUrlIfNeeded(originalDataUrl, maxChars);
}

async function compressDataUrlIfNeeded(
  dataUrl: string,
  maxChars = MAX_DATA_URL_LENGTH
): Promise<string> {
  if (!dataUrl || dataUrl.length <= maxChars) {
    return dataUrl;
  }
  if (!dataUrl.startsWith('data:image/')) {
    return dataUrl.slice(0, maxChars);
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Unable to optimize uploaded photo for cloud storage.'));
    img.onload = () => {
      const attempts = [
        { maxDim: 1400, quality: 0.84 },
        { maxDim: 1120, quality: 0.78 },
        { maxDim: 920, quality: 0.72 },
        { maxDim: 760, quality: 0.64 },
        { maxDim: 600, quality: 0.56 },
      ];
      for (const { maxDim, quality } of attempts) {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const webp = canvas.toDataURL('image/webp', quality);
        if (webp.startsWith('data:image/webp') && webp.length <= maxChars) {
          resolve(webp);
          return;
        }
        const jpeg = canvas.toDataURL('image/jpeg', quality);
        if (jpeg.length <= maxChars) {
          resolve(jpeg);
          return;
        }
      }
      reject(new Error('Image file is too large for cloud sync even after compression.'));
    };
    img.src = dataUrl;
  });
}

export async function ensureFirestoreImageDataUrl(input: string): Promise<string> {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, MAX_DATA_URL_LENGTH);
  }
  if (trimmed.startsWith('data:image/')) {
    return compressDataUrlIfNeeded(trimmed, MAX_DATA_URL_LENGTH);
  }
  if (trimmed.startsWith('/')) {
    try {
      const response = await fetch(trimmed, { cache: 'no-store' });
      if (!response.ok) return '';
      const blob = await response.blob();
      if (!blob.size) return '';
      return await blobToCompressedDataUrl(blob, MAX_DATA_URL_LENGTH);
    } catch {
      return '';
    }
  }
  return '';
}

function resolveSnapshotOverview(
  siteDoc: CloudPublicSiteDoc,
  mediaMap: Map<string, CloudPublicMediaDoc>
): CloudPublicSnapshot {
  const meta = siteDoc.homeMediaMeta || {
    logoMediaId: '',
    heroMediaId: '',
    primaryMediaId: '',
    humanitiesMediaId: '',
    libraryMediaId: '',
    morePhotosUrl: '',
    morePhotosLabel: 'View More Campus Photos',
    galleryEnabledForVisitors: true,
  };

  const resolveMediaUrl = (mediaId: string): string => {
    if (!mediaId) return '';
    return mediaMap.get(mediaId)?.dataUrl || '';
  };

  const galleryPhotos: GalleryPhoto[] = (siteDoc.galleryItems || [])
    .map((item): GalleryPhoto | null => {
      const media = mediaMap.get(item.mediaId);
      const imageUrl = media?.dataUrl || '';
      if (!imageUrl) return null;
      return {
        id: item.id,
        title: item.title || media?.title || 'Campus Photo',
        caption: item.caption || media?.caption || '',
        imageUrl,
        uploadedAt: item.uploadedAt || new Date().toISOString(),
        ...(item.editedAt ? { editedAt: item.editedAt } : {}),
        visibleToVisitors: true,
      };
    })
    .filter((item): item is GalleryPhoto => item !== null);

  const homeMedia: HomeMediaSettings = {
    logoImageUrl: resolveMediaUrl(meta.logoMediaId),
    heroImageUrl: resolveMediaUrl(meta.heroMediaId),
    primaryImageUrl: resolveMediaUrl(meta.primaryMediaId),
    humanitiesImageUrl: resolveMediaUrl(meta.humanitiesMediaId),
    libraryImageUrl: resolveMediaUrl(meta.libraryMediaId),
    morePhotosUrl: meta.morePhotosUrl || '',
    morePhotosLabel: meta.morePhotosLabel || 'View More Campus Photos',
    galleryEnabledForVisitors: true,
    galleryPhotos,
  };

  let updatedAtMs = 0;
  if (siteDoc.updatedAt instanceof Timestamp) {
    updatedAtMs = siteDoc.updatedAt.toMillis();
  } else if (typeof siteDoc.updatedAt === 'string') {
    const parsed = Date.parse(siteDoc.updatedAt);
    updatedAtMs = Number.isNaN(parsed) ? 0 : parsed;
  }

  const publishedAnnouncements = (siteDoc.announcements || [])
    .filter((a) => a.published !== false)
    .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));

  return {
    updatedAtMs,
    updatedByEmail: siteDoc.updatedByEmail || '',
    overview: {
      schoolName: siteDoc.schoolName || 'GS Karuganda',
      motto: siteDoc.motto || 'Excellence, Discipline & Community Service',
      location: siteDoc.location || 'Karuganda Sector, Rwanda',
      stats: {
        enrolledStudents: siteDoc.stats?.enrolledStudents ?? 0,
        nationalPassRate: siteDoc.stats?.nationalPassRate || '0%',
        educatorsCount: siteDoc.stats?.educatorsCount ?? 0,
        classesCount: siteDoc.stats?.classesCount ?? 0,
      },
      homeMedia,
      announcements: publishedAnnouncements,
      tuitionOverview: siteDoc.tuitionOverview || [],
      contacts: siteDoc.contacts,
      classes: siteDoc.classes || [],
      combinations: siteDoc.combinations || [],
    },
  };
}

export function subscribeToPublicCloudState(
  onUpdate: (snapshot: CloudPublicSnapshot | null) => void,
  onPermissionError?: (err: Error) => void
): () => void {
  let latestSiteDoc: CloudPublicSiteDoc | null = null;
  let latestMediaMap = new Map<string, CloudPublicMediaDoc>();
  let siteLoaded = false;
  let mediaLoaded = false;

  const emitIfReady = () => {
    if (!siteLoaded || !mediaLoaded) return;
    if (!latestSiteDoc) {
      onUpdate(null);
      return;
    }
    onUpdate(resolveSnapshotOverview(latestSiteDoc, latestMediaMap));
  };

  const siteRef = doc(db, 'public_site', 'overview');
  const unsubSite = onSnapshot(
    siteRef,
    (snap) => {
      siteLoaded = true;
      latestSiteDoc = snap.exists() ? (snap.data() as CloudPublicSiteDoc) : null;
      emitIfReady();
    },
    (error) => {
      const msg = error.message.toLowerCase();
      if (msg.includes('permission')) {
        try {
          handleFirestoreError(error, OperationType.GET, 'public_site/overview');
        } catch (wrapped) {
          onPermissionError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );

  const mediaQuery = query(
    collection(db, 'public_media'),
    where('visibleToVisitors', '==', true)
  );
  const unsubMedia = onSnapshot(
    mediaQuery,
    (snap) => {
      mediaLoaded = true;
      const nextMap = new Map<string, CloudPublicMediaDoc>();
      snap.forEach((docSnap) => {
        const data = docSnap.data() as CloudPublicMediaDoc;
        if (data && data.id) {
          nextMap.set(data.id, data);
        }
      });
      latestMediaMap = nextMap;
      emitIfReady();
    },
    (error) => {
      const msg = error.message.toLowerCase();
      if (msg.includes('permission')) {
        try {
          handleFirestoreError(error, OperationType.LIST, 'public_media');
        } catch (wrapped) {
          onPermissionError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );

  return () => {
    unsubSite();
    unsubMedia();
  };
}

export async function fetchPublicCloudStateOnce(): Promise<CloudPublicSnapshot | null> {
  let siteSnap;
  try {
    siteSnap = await getDoc(doc(db, 'public_site', 'overview'));
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission')) {
      handleFirestoreError(error, OperationType.GET, 'public_site/overview');
    }
    return null;
  }

  if (!siteSnap.exists()) return null;

  const mediaMap = new Map<string, CloudPublicMediaDoc>();
  try {
    const mediaSnap = await getDocs(
      query(collection(db, 'public_media'), where('visibleToVisitors', '==', true))
    );
    mediaSnap.forEach((docSnap) => {
      const data = docSnap.data() as CloudPublicMediaDoc;
      if (data && data.id) {
        mediaMap.set(data.id, data);
      }
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission')) {
      handleFirestoreError(error, OperationType.LIST, 'public_media');
    }
    return null;
  }

  return resolveSnapshotOverview(siteSnap.data() as CloudPublicSiteDoc, mediaMap);
}

export interface PublishPublicSiteInput {
  homeMedia: HomeMediaSettings;
  announcements: Announcement[];
  tuitionOverview: TuitionOverviewItem[];
  contacts: SchoolContactsSettings;
  classes: SchoolClass[];
  combinations: SchoolCombination[];
  stats?: {
    enrolledStudents: number;
    nationalPassRate: string;
    educatorsCount: number;
    classesCount: number;
  };
}

export type PublishResult =
  | { ok: true; mediaCount: number; updatedAt: string }
  | { ok: false; reason: 'auth_required' | 'not_admin'; message: string };

export async function publishPublicSiteToCloud(
  input: PublishPublicSiteInput
): Promise<PublishResult> {
  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      reason: 'auth_required',
      message: 'Connect Google Cloud Sync to save this permanently across server restarts and shared links.',
    };
  }
  const authorized = await isAuthorizedCloudAdmin(user);
  if (!authorized) {
    return {
      ok: false,
      reason: 'not_admin',
      message: `Signed-in Google account (${user.email || 'unknown'}) is not authorized for permanent cloud publishing.`,
    };
  }

  const slotEntries: Array<{
    slotKey: keyof typeof SLOT_MEDIA_IDS;
    mediaId: string;
    kind: MediaKind;
    title: string;
    rawUrl: string;
  }> = [
    {
      slotKey: 'logoImageUrl',
      mediaId: SLOT_MEDIA_IDS.logoImageUrl,
      kind: 'logo',
      title: 'Official GS Karuganda Logo',
      rawUrl: input.homeMedia.logoImageUrl || '',
    },
    {
      slotKey: 'heroImageUrl',
      mediaId: SLOT_MEDIA_IDS.heroImageUrl,
      kind: 'hero',
      title: 'Main Campus Hero Banner',
      rawUrl: input.homeMedia.heroImageUrl || '',
    },
    {
      slotKey: 'primaryImageUrl',
      mediaId: SLOT_MEDIA_IDS.primaryImageUrl,
      kind: 'primary',
      title: 'Nursery & Primary Campus Photo',
      rawUrl: input.homeMedia.primaryImageUrl || '',
    },
    {
      slotKey: 'humanitiesImageUrl',
      mediaId: SLOT_MEDIA_IDS.humanitiesImageUrl,
      kind: 'humanities',
      title: 'Humanity & Politics Showcase Photo',
      rawUrl: input.homeMedia.humanitiesImageUrl || '',
    },
    {
      slotKey: 'libraryImageUrl',
      mediaId: SLOT_MEDIA_IDS.libraryImageUrl,
      kind: 'library',
      title: 'Library & Study Hall Photo',
      rawUrl: input.homeMedia.libraryImageUrl || '',
    },
  ];

  const activeMediaIds = new Set<string>();
  const resolvedSlotIds: Record<keyof typeof SLOT_MEDIA_IDS, string> = {
    logoImageUrl: '',
    heroImageUrl: '',
    primaryImageUrl: '',
    humanitiesImageUrl: '',
    libraryImageUrl: '',
  };

  for (const slot of slotEntries) {
    const dataUrl = await ensureFirestoreImageDataUrl(slot.rawUrl);
    if (dataUrl) {
      activeMediaIds.add(slot.mediaId);
      resolvedSlotIds[slot.slotKey] = slot.mediaId;
      const mediaPayload: Record<string, unknown> = {
        id: slot.mediaId,
        kind: slot.kind,
        title: clampString(slot.title, 180),
        caption: '',
        dataUrl,
        visibleToVisitors: true,
        uploadedByUid: user.uid,
        updatedAt: serverTimestamp(),
      };
      const path = `public_media/${slot.mediaId}`;
      try {
        await setDoc(doc(db, 'public_media', slot.mediaId), mediaPayload);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  }

  const galleryItems: CloudGalleryMetaItem[] = [];
  for (const photo of (input.homeMedia.galleryPhotos || []).slice(0, 40)) {
    const dataUrl = await ensureFirestoreImageDataUrl(photo.imageUrl || '');
    if (!dataUrl) continue;
    const cleanId = sanitizeId(photo.id, 'gal');
    const mediaId = cleanId.startsWith('gal_') ? cleanId : `gal_${cleanId}`;
    activeMediaIds.add(mediaId);

    const mediaPayload: Record<string, unknown> = {
      id: mediaId,
      kind: 'gallery',
      title: clampString(photo.title || 'Campus Photo', 180),
      caption: clampString(photo.caption || '', 400),
      dataUrl,
      visibleToVisitors: true,
      uploadedByUid: user.uid,
      updatedAt: serverTimestamp(),
    };
    const path = `public_media/${mediaId}`;
    try {
      await setDoc(doc(db, 'public_media', mediaId), mediaPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }

    galleryItems.push({
      id: sanitizeId(photo.id, 'gal'),
      title: clampString(photo.title || 'Campus Photo', 180),
      caption: clampString(photo.caption || '', 400),
      mediaId,
      uploadedAt: clampString(photo.uploadedAt || new Date().toISOString(), 64),
      editedAt: clampString(photo.editedAt || '', 64),
      visibleToVisitors: true,
    });
  }

  // Delete orphaned/removed media documents so removed photos stay gone for all users
  try {
    const existingMediaSnap = await getDocs(collection(db, 'public_media'));
    for (const existingDoc of existingMediaSnap.docs) {
      if (!activeMediaIds.has(existingDoc.id)) {
        await deleteDoc(doc(db, 'public_media', existingDoc.id));
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'public_media');
  }

  const sanitizedAnnouncements = (input.announcements || [])
    .filter((a) => a.published !== false)
    .slice(0, 40)
    .map((a) => ({
      id: sanitizeId(a.id, 'ann'),
      title: clampString(a.title, 180),
      category: a.category || 'Academics',
      summary: clampString(a.summary, 400),
      body: clampString(a.body, 4000),
      published: true,
      publishedAt: clampString(a.publishedAt || new Date().toISOString(), 64),
      authorName: clampString(a.authorName || 'Administration', 120),
    }));

  const sanitizedTuition = (input.tuitionOverview || []).slice(0, 25).map((t) => ({
    id: sanitizeId(t.id, 'tui'),
    label: clampString(t.label, 140),
    amountRwf: Math.max(0, Math.round(Number(t.amountRwf) || 0)),
    periodLabel: clampString(t.periodLabel || '/ term', 40),
    note: clampString(t.note || '', 240),
  }));

  const sanitizedAdditionalContacts: SchoolContactEntry[] = (
    input.contacts?.additionalContacts || []
  )
    .slice(0, 25)
    .map((c) => ({
      id: sanitizeId(c.id, 'cnt'),
      officeName: clampString(c.officeName, 140),
      contactPerson: clampString(c.contactPerson || '', 120),
      phone: clampString(c.phone || '', 64),
      email: clampString(c.email || '', 160),
      hours: clampString(c.hours || '', 120),
      location: clampString(c.location || '', 160),
    }));

  const sanitizedClasses = (input.classes || []).slice(0, 60).map((c) => ({
    id: sanitizeId(c.id, 'cls'),
    name: clampString(c.name, 80),
    baseClass: clampString(c.baseClass || '', 60),
    subClass: clampString(c.subClass || '', 40),
    level: clampString(c.level, 80),
    stream: clampString(c.stream, 60),
    combination: clampString(c.combination || '', 80),
    defaultTermFee: Math.max(0, Math.round(Number(c.defaultTermFee) || 0)),
    subjects: Array.isArray(c.subjects)
      ? c.subjects.slice(0, 25).map((s) => clampString(s, 80)).filter(Boolean)
      : [],
    classTeacher: clampString(c.classTeacher || '', 120),
    room: clampString(c.room || '', 80),
    createdAt: clampString(c.createdAt || new Date().toISOString(), 64),
  }));

  const sanitizedCombinations = (input.combinations || []).slice(0, 30).map((c) => ({
    id: sanitizeId(c.id, 'comb'),
    name: clampString(c.name, 100),
    code: clampString(c.code, 24),
    stream: clampString(c.stream, 60),
    description: clampString(c.description || '', 400),
    defaultTermFee: Math.max(0, Math.round(Number(c.defaultTermFee) || 0)),
    subjects: Array.isArray(c.subjects)
      ? c.subjects.slice(0, 25).map((s) => clampString(s, 80)).filter(Boolean)
      : [],
    createdAt: clampString(c.createdAt || new Date().toISOString(), 64),
  }));

  const overviewPayload = {
    schoolName: 'GS Karuganda',
    motto: 'Excellence, Discipline & Community Service',
    location: 'Karuganda Sector, Rwanda',
    stats: {
      enrolledStudents: Math.max(0, Math.round(input.stats?.enrolledStudents ?? 0)),
      nationalPassRate: clampString(input.stats?.nationalPassRate || '0%', 32),
      educatorsCount: Math.max(0, Math.round(input.stats?.educatorsCount ?? 0)),
      classesCount: Math.max(0, Math.round(input.stats?.classesCount ?? 0)),
    },
    homeMediaMeta: {
      logoMediaId: resolvedSlotIds.logoImageUrl,
      heroMediaId: resolvedSlotIds.heroImageUrl,
      primaryMediaId: resolvedSlotIds.primaryImageUrl,
      humanitiesMediaId: resolvedSlotIds.humanitiesImageUrl,
      libraryMediaId: resolvedSlotIds.libraryImageUrl,
      morePhotosUrl: clampString(input.homeMedia.morePhotosUrl || '', 500),
      morePhotosLabel: clampString(
        input.homeMedia.morePhotosLabel || 'View More Campus Photos',
        120
      ),
      galleryEnabledForVisitors: true,
    },
    galleryItems,
    announcements: sanitizedAnnouncements,
    tuitionOverview: sanitizedTuition,
    contacts: {
      campusTitle: clampString(input.contacts?.campusTitle || 'Groupe Scolaire Karuganda', 160),
      campusAddress: clampString(input.contacts?.campusAddress || 'Karuganda Sector, Rwanda', 240),
      officeHoursWeekday: clampString(
        input.contacts?.officeHoursWeekday || 'Monday – Friday: 07:30 – 17:00',
        160
      ),
      officeHoursWeekend: clampString(
        input.contacts?.officeHoursWeekend || 'Saturday Registrar Desk: 08:30 – 12:30',
        160
      ),
      primaryPhone: clampString(input.contacts?.primaryPhone || '+250 788 412 900', 64),
      primaryEmail: clampString(input.contacts?.primaryEmail || 'elietuyishime01@gmail.com', 160),
      additionalContacts: sanitizedAdditionalContacts,
    },
    classes: sanitizedClasses,
    combinations: sanitizedCombinations,
    updatedByUid: user.uid,
    updatedByEmail: clampString(user.email || 'elietuyishime01@gmail.com', 160),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'public_site', 'overview'), overviewPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'public_site/overview');
  }

  return {
    ok: true,
    mediaCount: activeMediaIds.size,
    updatedAt: new Date().toISOString(),
  };
}

export function mergeOverviewWithCloud(
  expressOverview: PublicOverviewResponse | null,
  cloudSnapshot: CloudPublicSnapshot | null
): PublicOverviewResponse | null {
  if (!expressOverview && !cloudSnapshot) return null;
  if (!cloudSnapshot) return expressOverview;
  if (!expressOverview) return cloudSnapshot.overview;

  const cloud = cloudSnapshot.overview;
  // Firestore is authoritative for Admin-uploaded public content across restarts and URLs.
  // Keep live serverBootId/dbVersion and live student enrollment count from Express when present.
  return {
    ...expressOverview,
    schoolName: cloud.schoolName || expressOverview.schoolName,
    motto: cloud.motto || expressOverview.motto,
    location: cloud.location || expressOverview.location,
    stats: {
      enrolledStudents: expressOverview.stats?.enrolledStudents ?? 0,
      nationalPassRate: expressOverview.stats?.nationalPassRate || '0%',
      educatorsCount: expressOverview.stats?.educatorsCount ?? 0,
      classesCount: expressOverview.stats?.classesCount ?? 0,
    },
    homeMedia: {
      logoImageUrl: cloud.homeMedia.logoImageUrl || expressOverview.homeMedia?.logoImageUrl || '',
      heroImageUrl: cloud.homeMedia.heroImageUrl || expressOverview.homeMedia?.heroImageUrl || '',
      primaryImageUrl: cloud.homeMedia.primaryImageUrl || expressOverview.homeMedia?.primaryImageUrl || '',
      humanitiesImageUrl:
        cloud.homeMedia.humanitiesImageUrl || expressOverview.homeMedia?.humanitiesImageUrl || '',
      libraryImageUrl: cloud.homeMedia.libraryImageUrl || expressOverview.homeMedia?.libraryImageUrl || '',
      morePhotosUrl: cloud.homeMedia.morePhotosUrl || expressOverview.homeMedia?.morePhotosUrl || '',
      morePhotosLabel:
        cloud.homeMedia.morePhotosLabel ||
        expressOverview.homeMedia?.morePhotosLabel ||
        'View More Campus Photos',
      galleryEnabledForVisitors: true,
      galleryPhotos:
        cloud.homeMedia.galleryPhotos.length > 0 || cloudSnapshot.updatedAtMs > 0
          ? cloud.homeMedia.galleryPhotos
          : expressOverview.homeMedia?.galleryPhotos || [],
    },
    announcements:
      cloudSnapshot.updatedAtMs > 0
        ? cloud.announcements
        : expressOverview.announcements || [],
    tuitionOverview:
      cloudSnapshot.updatedAtMs > 0 || cloud.tuitionOverview.length > 0
        ? cloud.tuitionOverview
        : expressOverview.tuitionOverview || [],
    contacts: cloud.contacts || expressOverview.contacts,
    classes:
      cloudSnapshot.updatedAtMs > 0 || cloud.classes.length > 0
        ? cloud.classes
        : expressOverview.classes || [],
    combinations:
      cloudSnapshot.updatedAtMs > 0 || cloud.combinations.length > 0
        ? cloud.combinations
        : expressOverview.combinations || [],
  };
}

// --- Permanent Admin School Vault (Fees, Tuition, Academics, Joined Friends & Chats) ---

export interface SchoolVaultInput {
  tuitionOverview: TuitionOverviewItem[];
  payments: FeePayment[];
  students: Student[];
  classes: SchoolClass[];
  combinations: SchoolCombination[];
  grades: GradeRecord[];
  attendance: AttendanceRecord[];
  admissions: AdmissionApplication[];
  announcements: Announcement[];
  studentNews: StudentNewsItem[];
  contacts: SchoolContactsSettings;
  deliberation: {
    studentDisciplineDeductions: StudentDisciplineDeduction[];
    classDeliberationDeductions: ClassDeliberationDeduction[];
    deliberationVerdicts?: DeliberationVerdict[];
  };
  users: UserProfile[];
  friendRequests: FriendRequest[];
  directConversations: DirectConversation[];
}

export interface CloudSchoolRestorePayload {
  tuitionOverview?: TuitionOverviewItem[];
  studentFees?: Array<{ id: string; regNo: string; termFeeTotal: number; termFeePaid: number }>;
  payments?: FeePayment[];
  students?: Student[];
  classes?: SchoolClass[];
  combinations?: SchoolCombination[];
  grades?: GradeRecord[];
  attendance?: AttendanceRecord[];
  admissions?: AdmissionApplication[];
  announcements?: Announcement[];
  studentNews?: StudentNewsItem[];
  contacts?: SchoolContactsSettings;
  deliberation?: SchoolVaultInput['deliberation'];
  userProfiles?: Array<UserProfile & { linkedStudentRegNos?: string[] }>;
  friendRequests?: Array<FriendRequest & { fromEmail?: string; toEmail?: string }>;
  directConversations?: Array<DirectConversation & { participantEmails?: string[] }>;
}

const MAX_SHARD_JSON_LEN = 800_000;

function fitShardJson(obj: Record<string, unknown>, trimKeys: string[]): string {
  const copy: Record<string, unknown> = { ...obj };
  let serialized = JSON.stringify(copy);
  if (serialized.length <= MAX_SHARD_JSON_LEN) return serialized;
  for (const key of trimKeys) {
    const val = copy[key];
    if (Array.isArray(val) && val.length > 20) {
      let len = val.length;
      while (len > 10 && serialized.length > MAX_SHARD_JSON_LEN) {
        len = Math.floor(len * 0.75);
        copy[key] = val.slice(0, len);
        serialized = JSON.stringify(copy);
      }
    }
    if (serialized.length <= MAX_SHARD_JSON_LEN) break;
  }
  return serialized.length <= MAX_SHARD_JSON_LEN
    ? serialized
    : serialized.slice(0, MAX_SHARD_JSON_LEN);
}

export async function syncSchoolVaultToCloud(input: SchoolVaultInput): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  const authorized = await isAuthorizedCloudAdmin(user);
  if (!authorized) return false;

  const studentRegById = new Map(input.students.map((s) => [s.id, s.regNo]));
  const userEmailById = new Map(
    input.users.map((u) => [u.id, String(u.email || '').trim().toLowerCase()])
  );

  // Strip potentially large inline base64 photos from students/users inside the JSON vault
  // (keep /uploads/... or short URLs; keep all core student, fee, academic, & contact fields intact)
  const compactStudents = input.students.map((s) => ({
    ...s,
    photoUrl: s.photoUrl && s.photoUrl.length <= 2000 ? s.photoUrl : undefined,
    guardianPhotoUrl:
      s.guardianPhotoUrl && s.guardianPhotoUrl.length <= 2000 ? s.guardianPhotoUrl : undefined,
  }));

  const feesPayloadObj = {
    tuitionOverview: (input.tuitionOverview || []).slice(0, 50),
    studentFees: compactStudents.map((s) => ({
      id: s.id,
      regNo: s.regNo,
      termFeeTotal: Math.max(0, Math.round(Number(s.termFeeTotal) || 0)),
      termFeePaid: Math.max(0, Math.round(Number(s.termFeePaid) || 0)),
    })),
    payments: (input.payments || []).slice(0, 1500),
  };

  const academicsPayloadObj = {
    classes: input.classes || [],
    combinations: input.combinations || [],
    students: compactStudents,
    grades: input.grades || [],
    attendance: (input.attendance || []).slice(0, 2500),
    admissions: input.admissions || [],
    announcements: input.announcements || [],
    studentNews: input.studentNews || [],
    contacts: input.contacts,
    deliberation: input.deliberation,
  };

  const socialPayloadObj = {
    userProfiles: (input.users || [])
      .filter((u) => u.role !== 'admin')
      .map((u) => ({
        ...u,
        photoUrl: u.photoUrl && u.photoUrl.length <= 2000 ? u.photoUrl : undefined,
        linkedStudentRegNos: (u.linkedStudentIds || [])
          .map((sid) => studentRegById.get(sid))
          .filter((r): r is string => Boolean(r)),
      })),
    friendRequests: (input.friendRequests || []).map((fr) => ({
      ...fr,
      ...(userEmailById.get(fr.fromUserId) ? { fromEmail: userEmailById.get(fr.fromUserId) } : {}),
      ...(userEmailById.get(fr.toUserId) ? { toEmail: userEmailById.get(fr.toUserId) } : {}),
    })),
    directConversations: (input.directConversations || []).map((conv) => ({
      ...conv,
      participantEmails: conv.participantIds
        .map((pid) => userEmailById.get(pid))
        .filter((e): e is string => Boolean(e)),
      messages: (conv.messages || []).slice(-120),
    })),
  };

  const shards: Array<{
    id: 'fees_state' | 'academics_state' | 'social_state';
    payloadJson: string;
    itemCount: number;
  }> = [
    {
      id: 'fees_state',
      payloadJson: fitShardJson(feesPayloadObj, ['payments', 'studentFees']),
      itemCount:
        feesPayloadObj.tuitionOverview.length +
        feesPayloadObj.studentFees.length +
        feesPayloadObj.payments.length,
    },
    {
      id: 'academics_state',
      payloadJson: fitShardJson(academicsPayloadObj, ['attendance', 'grades', 'admissions']),
      itemCount:
        academicsPayloadObj.students.length +
        academicsPayloadObj.classes.length +
        academicsPayloadObj.grades.length,
    },
    {
      id: 'social_state',
      payloadJson: fitShardJson(socialPayloadObj, ['directConversations', 'friendRequests']),
      itemCount:
        socialPayloadObj.friendRequests.length +
        socialPayloadObj.directConversations.length +
        socialPayloadObj.userProfiles.length,
    },
  ];

  for (const shard of shards) {
    const path = `school_backups/${shard.id}`;
    try {
      await setDoc(doc(db, 'school_backups', shard.id), {
        id: shard.id,
        payloadJson: shard.payloadJson,
        itemCount: shard.itemCount,
        updatedByUid: user.uid,
        updatedByEmail: clampString(user.email || 'elietuyishime01@gmail.com', 160),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
  return true;
}

export async function fetchSchoolVaultFromCloud(): Promise<CloudSchoolRestorePayload | null> {
  const user = auth.currentUser;
  if (!user) return null;
  const authorized = await isAuthorizedCloudAdmin(user);
  if (!authorized) return null;

  const shardIds = ['fees_state', 'academics_state', 'social_state'] as const;
  const merged: CloudSchoolRestorePayload = {};
  let anyFound = false;

  for (const shardId of shardIds) {
    const path = `school_backups/${shardId}`;
    try {
      const snap = await getDoc(doc(db, 'school_backups', shardId));
      if (!snap.exists()) continue;
      const data = snap.data() as { payloadJson?: string };
      if (!data.payloadJson) continue;
      const parsed = JSON.parse(data.payloadJson) as Partial<CloudSchoolRestorePayload>;
      Object.assign(merged, parsed);
      anyFound = true;
    } catch (error) {
      const msg = error instanceof Error ? error.message.toLowerCase() : '';
      if (msg.includes('permission')) {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }
  }

  return anyFound ? merged : null;
}

// --- Per-User Permanent Social Vault (Joined Friends & Direct/Group Chats) ---

export interface CloudUserFriendRecord {
  friendId: string;
  friendEmailKey: string;
  friendName: string;
  friendRole: string;
  direction: 'sent' | 'received';
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
  respondedAt?: string;
}

export interface CloudUserConversationRecord extends DirectConversation {
  participantEmailKeys: string[];
}

export async function syncUserSocialToCloud(params: {
  currentUserId: string;
  people: ChatDirectoryPerson[];
  friendRequests: FriendRequest[];
  conversations: DirectConversation[];
}): Promise<boolean> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified || !fbUser.email) return false;

  const personById = new Map(params.people.map((p) => [p.id, p]));
  const friends: CloudUserFriendRecord[] = [];
  for (const fr of params.friendRequests.slice(0, 250)) {
    const isSender = fr.fromUserId === params.currentUserId;
    const otherId = isSender ? fr.toUserId : fr.fromUserId;
    const other = personById.get(otherId);
    friends.push({
      friendId: otherId,
      friendEmailKey: other?.emailKey || '',
      friendName: other?.fullName || 'School Member',
      friendRole: other?.role || 'parent',
      direction: isSender ? 'sent' : 'received',
      status: fr.status,
      createdAt: fr.createdAt,
      ...(fr.respondedAt ? { respondedAt: fr.respondedAt } : {}),
    });
  }

  const compactConversations: CloudUserConversationRecord[] = params.conversations
    .slice(0, 80)
    .map((conv) => ({
      ...conv,
      participantEmailKeys: conv.participantIds
        .map((pid) => personById.get(pid)?.emailKey || '')
        .filter(Boolean),
      messages: (conv.messages || []).slice(-80),
    }));

  let conversationsJson = JSON.stringify(compactConversations);
  if (conversationsJson.length > 420_000) {
    conversationsJson = JSON.stringify(
      compactConversations.map((c) => ({ ...c, messages: c.messages.slice(-25) }))
    );
    if (conversationsJson.length > 440_000) {
      conversationsJson = '[]';
    }
  }

  const path = `user_social_backups/${fbUser.uid}`;
  try {
    await setDoc(doc(db, 'user_social_backups', fbUser.uid), {
      ownerUid: fbUser.uid,
      ownerEmail: clampString(fbUser.email, 160),
      friends,
      conversationsJson,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchUserSocialFromCloud(): Promise<{
  friends: CloudUserFriendRecord[];
  conversations: CloudUserConversationRecord[];
} | null> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;
  const path = `user_social_backups/${fbUser.uid}`;
  try {
    const snap = await getDoc(doc(db, 'user_social_backups', fbUser.uid));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      friends?: CloudUserFriendRecord[];
      conversationsJson?: string;
    };
    let conversations: CloudUserConversationRecord[] = [];
    if (data.conversationsJson) {
      try {
        const parsed = JSON.parse(data.conversationsJson);
        if (Array.isArray(parsed)) conversations = parsed;
      } catch {
        conversations = [];
      }
    }
    return {
      friends: Array.isArray(data.friends) ? data.friends : [],
      conversations,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('permission')) {
      handleFirestoreError(error, OperationType.GET, path);
    }
    return null;
  }
}
