/** Tab-local photographs of recent throws. Originals remain in the separate training store. */
export class EvidenceHistory {
  private entries = new Map<string, { url: string; bytes: number; tip?: [number, number] }>();
  private bytes = 0;
  constructor(private maxImages = 512, private maxBytes = 32 * 1024 * 1024) {}

  add(dartId: string, blob: Blob, tip?: [number, number]): string | undefined {
    const existing = this.entries.get(dartId);
    if (existing) return existing.url;
    if (blob.size > this.maxBytes) return;
    const url = URL.createObjectURL(blob);
    this.entries.set(dartId, { url, bytes: blob.size, tip });
    this.bytes += blob.size;
    while (this.entries.size > this.maxImages || this.bytes > this.maxBytes) this.delete(this.entries.keys().next().value!);
    return url;
  }
  tip(dartId: string) { return this.entries.get(dartId)?.tip; }
  delete(dartId: string) {
    const entry = this.entries.get(dartId);
    if (!entry) return;
    URL.revokeObjectURL(entry.url);
    this.bytes -= entry.bytes;
    this.entries.delete(dartId);
  }
  images(): Record<string, string> { return Object.fromEntries([...this.entries].map(([id, entry]) => [id, entry.url])); }
  clear() { for (const id of this.entries.keys()) this.delete(id); }
}
