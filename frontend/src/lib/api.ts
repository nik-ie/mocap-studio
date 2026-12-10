// Typed client for the server's JSON API.
import type { CleanupOptions, ExportFormat, ImportJob, ImportOptions, Preview, Rotation,
  RotationSuggestion, Settings, StagedUpload, Status, StillLook, TakeMeta, Units, VideoRef } from "./types";

export class ApiError extends Error {}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError("Can't reach the Mocap Studio server");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.error ?? `${res.status} ${res.statusText}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

function query(options: Record<string, unknown>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(options)) if (v !== undefined && v !== null) q.set(k, String(v));
  return q.toString();
}

export const api = {
  status: () => request<Status & { edges: { pose: [number, number][]; hand: [number, number][] } }>("GET", "/api/status"),
  updateSettings: (changes: Partial<Settings>) => request<Settings>("PATCH", "/api/settings", changes),

  startRecording: () => request<{ elapsed: number; frames: number }>("POST", "/api/record/start"),
  stopRecording: (discard = false) =>
    request<{ take: TakeMeta | null }>("POST", `/api/record/stop${discard ? "?discard=1" : ""}`),

  takes: () => request<TakeMeta[]>("GET", "/api/takes"),
  take: (id: string) => request<TakeMeta>("GET", `/api/takes/${id}`),
  renameTake: (id: string, name: string) => request<TakeMeta>("PATCH", `/api/takes/${id}`, { name }),
  deleteTake: (id: string) => request<void>("DELETE", `/api/takes/${id}`),
  uploadTake: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<TakeMeta>("POST", "/api/takes", form);
  },
  preview: (id: string, options: CleanupOptions) =>
    request<Preview>("GET", `/api/takes/${id}/preview?${query({ ...options })}`),
  exportUrl: (id: string, format: ExportFormat, options: CleanupOptions & { units?: Units }) =>
    `/api/takes/${id}/export.${format}?${query({ ...options })}`,
  videoUrl: (id: string) => `/api/takes/${id}/video`,

  imports: () => request<ImportJob[]>("GET", "/api/imports"),
  cancelImport: (id: string) => request<void>("DELETE", `/api/imports/${id}`),
  startImport: (upload: string, options: ImportOptions) =>
    request<ImportJob>("POST", "/api/imports", { upload, options }),
  retrack: (takeId: string, options: Partial<ImportOptions>) =>
    request<ImportJob>("POST", `/api/takes/${takeId}/retrack`, options),

  uploads: () => request<StagedUpload[]>("GET", "/api/uploads"),
  discardUpload: (id: string) => request<void>("DELETE", `/api/uploads/${id}`),

  /** A still of a video at `t` seconds, rotated as it would be tracked. */
  stillUrl: (v: VideoRef, t: number, rotate: Rotation, width?: number) =>
    `/api/${v.kind}/${v.id}/frame.jpg?${query({ t: t.toFixed(2), rotate, w: width })}`,
  look: (v: VideoRef, t: number, rotate: Rotation) =>
    request<StillLook>("GET", `/api/${v.kind}/${v.id}/look?${query({ t: t.toFixed(2), rotate })}`),
  orientation: (v: VideoRef) => request<RotationSuggestion>("GET", `/api/${v.kind}/${v.id}/orientation`),

  /** Upload a video to check before importing, reporting upload progress (0..1). */
  stageUpload(file: File, onProgress?: (p: number) => void): Promise<StagedUpload> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append("file", file);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/uploads");
      xhr.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let data: any = null;
        try { data = JSON.parse(xhr.responseText); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new ApiError(data?.error ?? `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new ApiError("Upload failed: can't reach the server"));
      xhr.send(form);
    });
  },
};
