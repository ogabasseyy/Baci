import type { QuizRoomSealManifest } from './contracts';

export type ArchiveSeal = Pick<
  QuizRoomSealManifest,
  'eventId' | 'roomId' | 'attemptCount' | 'roomChecksumSha256'
>;
export interface ArchiveBucket {
  get(key: string): Promise<Pick<R2ObjectBody, 'size' | 'text'> | null>;
  put(key: string, value: string, options: R2PutOptions): Promise<unknown>;
}
export const ARCHIVE_PAGE_SIZE = 32;
export interface ArchiveReceipt {
  archiveKey: string;
  archiveSha256: string;
  signature: string;
}
export interface ArchiveProgress {
  parts: number;
  count: number;
  cursor: string;
  lastHash: string | null;
}
export const initialArchiveProgress: ArchiveProgress = {
  parts: 0,
  count: 0,
  cursor: '',
  lastHash: null,
};
