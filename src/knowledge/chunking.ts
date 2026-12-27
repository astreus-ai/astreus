/**
 * Split text into sentences at terminal punctuation that is followed by
 * whitespace. Dots inside domains, version numbers and decimals
 * (status.example.com, 0.6.1, 7.8%) are not boundaries, and trailing text
 * without final punctuation is kept, so no part of the input is dropped.
 */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

/** A chunk shorter than this carries too little context by itself and joins the previous one. */
export const MIN_CHUNK_LENGTH = 50;

/**
 * Group sentences into chunks of about `chunkSize` characters. Each new chunk
 * starts with the last words of the previous one, in proportion to
 * `chunkOverlap / chunkSize`, so context carries across chunk boundaries.
 * No text is dropped, however short.
 */
export function chunkText(text: string, chunkSize: number, chunkOverlap: number): string[] {
  const chunks: string[] = [];
  let currentChunk = '';

  for (const sentence of splitSentences(text)) {
    // Close the current chunk when this sentence would push it past the size limit
    if (currentChunk.length + sentence.length > chunkSize && currentChunk) {
      chunks.push(currentChunk.trim());

      const words = currentChunk.trim().split(' ');
      const overlapWordCount = Math.floor(words.length * (chunkOverlap / chunkSize));
      currentChunk = overlapWordCount > 0 ? words.slice(-overlapWordCount).join(' ') + ' ' : '';
    }

    currentChunk += sentence + ' ';
  }

  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  return chunks.reduce<string[]>((merged, chunk) => {
    if (chunk.length < MIN_CHUNK_LENGTH && merged.length > 0) {
      merged[merged.length - 1] += ` ${chunk}`;
    } else {
      merged.push(chunk);
    }
    return merged;
  }, []);
}
