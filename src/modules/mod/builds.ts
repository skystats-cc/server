import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { modBuilds } from '../../db/schema.js';
import { config } from '../../lib/config.js';
import { AppError, ConflictError, NotFoundError } from '../../lib/errors.js';
import { looksLikeJar } from './jar.js';
import { audit } from '../audit/audit.repo.js';

export const MAX_JAR_BYTES = 40 * 1024 * 1024;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,31}$/;

const file = (id: string) => join(config.MOD_FILES_DIR, `${id}.jar`);
const view = (r: typeof modBuilds.$inferSelect) => ({
  id: r.id,
  version: r.version,
  minecraftVersion: r.minecraftVersion,
  channel: r.channel,
  filename: r.filename,
  sizeBytes: r.sizeBytes,
  sha256: r.sha256,
  notes: r.notes,
  downloads: r.downloads,
  createdAt: r.createdAt,
  url: `/v1/mod/builds/${r.id}/download`,
});

export const buildsService = {
  async list() {
    return (await db.select().from(modBuilds).orderBy(desc(modBuilds.createdAt))).map(view);
  },

  async upload(staffAccountId: string, meta: { version: string; minecraftVersion: string; channel: 'release' | 'beta'; notes?: string; filename?: string }, body: Buffer) {
    if (!VERSION.test(meta.version) || !VERSION.test(meta.minecraftVersion)) throw new AppError(400, 'bad_version', 'Versions can use letters, numbers and . + _ - only');
    if (body.length > MAX_JAR_BYTES) throw new AppError(413, 'too_large', 'Jar is over 40 MB');
    if (!looksLikeJar(body)) throw new AppError(400, 'not_a_jar', 'That file is not a jar');
    const [dup] = await db.select({ id: modBuilds.id }).from(modBuilds).where(sql`${modBuilds.version} = ${meta.version} and ${modBuilds.minecraftVersion} = ${meta.minecraftVersion}`);
    if (dup) throw new ConflictError('exists', `${meta.version} for Minecraft ${meta.minecraftVersion} is already uploaded. Delete it first to replace it.`);
    const id = randomUUID();
    await mkdir(config.MOD_FILES_DIR, { recursive: true });
    await writeFile(file(id), body);
    const filename = (meta.filename ?? '').replace(/[^0-9A-Za-z._+-]/g, '_').slice(0, 100) || `skystats-${meta.version}+${meta.minecraftVersion}.jar`;
    const [row] = await db
      .insert(modBuilds)
      .values({
        id,
        version: meta.version,
        minecraftVersion: meta.minecraftVersion,
        channel: meta.channel,
        filename,
        sizeBytes: body.length,
        sha256: createHash('sha256').update(body).digest('hex'),
        notes: meta.notes?.slice(0, 1000) || null,
        uploadedBy: staffAccountId,
      })
      .returning();
    await audit.log('staff', 'mod.build_uploaded', staffAccountId, { version: meta.version, minecraftVersion: meta.minecraftVersion, sizeBytes: body.length });
    return view(row!);
  },

  async remove(staffAccountId: string, id: string) {
    const [row] = await db.delete(modBuilds).where(eq(modBuilds.id, id)).returning();
    if (!row) throw new NotFoundError('build');
    await rm(file(id), { force: true });
    await audit.log('staff', 'mod.build_deleted', staffAccountId, { version: row.version, minecraftVersion: row.minecraftVersion });
  },

  /** Counts the download and returns the bytes */
  async download(id: string) {
    const [row] = await db.update(modBuilds).set({ downloads: sql`${modBuilds.downloads} + 1` }).where(eq(modBuilds.id, id)).returning();
    if (!row) throw new NotFoundError('build');
    try {
      return { row, data: await readFile(file(id)) };
    } catch {
      throw new NotFoundError('build file');
    }
  },
};
