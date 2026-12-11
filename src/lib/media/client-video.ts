/** Browser-only: read duration and size of a video file through a hidden <video> element. */
export interface VideoMeta {
  width: number;
  height: number;
  durationMs: number;
}

/** Resolves null when the browser cannot read the metadata (unsupported codec, corrupt file, timeout). */
export function readVideoMeta(url: string, timeoutMs = 10_000): Promise<VideoMeta | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    let done = false;
    const finish = (m: VideoMeta | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      resolve(m);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    v.onloadedmetadata = () => {
      const ms = Math.round(v.duration * 1000);
      finish(Number.isFinite(ms) && ms > 0 && v.videoWidth > 0 && v.videoHeight > 0 ? { width: v.videoWidth, height: v.videoHeight, durationMs: ms } : null);
    };
    v.onerror = () => finish(null);
    v.src = url;
  });
}
