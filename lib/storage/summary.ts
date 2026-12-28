import { eq, isNotNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { audioRenditions, books, chunks, storageReservations } from '@/lib/db/schema'
import { cloudUsage, type CloudUsage } from './quota'

export type StorageSummary = {
  usage: CloudUsage
  books: {
    id: string
    title: string
    home: 'cloud' | 'device' | null
    deviceLabel: string | null
    sizeBytes: number
    // deviceId added for R6 fix round 1: the runner's ensureHome() has to
    // know not just THAT a book has a live reservation but WHOSE it is -
    // "any reservation exists" let a device with none of its own slip into
    // cloud mode by riding another device's in-progress run.
    reservation: { kind: string; bytes: number; deviceId: string } | null
  }[]
}

export async function storageSummary(userId: string): Promise<StorageSummary> {
  const rows = await db
    .select({
      id: books.id,
      title: books.title,
      home: books.audioHome,
      deviceLabel: books.audioDeviceLabel,
      sizeBytes: sql<number>`coalesce(sum(${audioRenditions.sizeBytes}) filter (where ${isNotNull(audioRenditions.storageKey)}), 0)::bigint`,
      kind: storageReservations.kind,
      reserved: storageReservations.bytes,
      reservationDeviceId: storageReservations.deviceId,
    })
    .from(books)
    .leftJoin(chunks, eq(chunks.bookId, books.id))
    .leftJoin(audioRenditions, eq(audioRenditions.chunkId, chunks.id))
    .leftJoin(storageReservations, eq(storageReservations.bookId, books.id))
    .where(eq(books.userId, userId))
    .groupBy(books.id, storageReservations.id)
  return {
    usage: await cloudUsage(userId),
    books: rows.map((r) => ({
      id: r.id,
      title: r.title,
      home: r.home,
      deviceLabel: r.deviceLabel,
      sizeBytes: Number(r.sizeBytes),
      reservation: r.kind
        ? { kind: r.kind, bytes: Number(r.reserved), deviceId: r.reservationDeviceId! }
        : null,
    })),
  }
}
