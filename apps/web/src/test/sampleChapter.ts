import type { Chunk, TutorPack } from '@saha/shared';
import answerFile from '../../../../fixtures/tutor/electric-circuits.json';
import chunkFile from '../../../../fixtures/chapter/electric-circuits.chunks.json';

/** The sample chapter exactly as the server chunks it (kept current by a server test). */
export const sampleChunks = chunkFile as Chunk[];

export const samplePack: TutorPack = {
  provider: { kind: 'tutor', name: 'Cached answers', simulated: true },
  answers: answerFile.answers,
};

/** The chunk containing `text`; throws so a fixture change fails loudly. */
export function chunkWith(text: string): Chunk {
  const chunk = sampleChunks.find((c) => c.text.includes(text));
  if (!chunk) throw new Error(`No sample chunk contains “${text}”`);
  return chunk;
}
