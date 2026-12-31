import { customFetch } from "@workspace/api-client-react";
import { apiUrl } from "@/lib/api-url";

export type UploadFolder = "profiles" | "records" | "materials";

export type UploadResult = {
  url: string;
  fileName: string;
  contentType: string;
  size: number;
};

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const DOCUMENT_TYPES = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.png,.jpg,.jpeg,.webp";

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read selected file"));
    reader.readAsDataURL(file);
  });
}

export async function uploadFile(file: File, folder: UploadFolder): Promise<UploadResult> {
  const data = await readFileAsDataUrl(file);
  return customFetch<UploadResult>("/api/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder, fileName: file.name, data }),
  });
}

/**
 * Open a material or record. Our own uploads are private, so they are fetched with
 * the user's login first; other links open directly.
 */
export async function openFile(url: string): Promise<void> {
  if (!url.startsWith("/api/uploads/")) {
    window.open(apiUrl(url), "_blank", "noopener,noreferrer");
    return;
  }

  // Open the tab now: browsers block tabs that open after a delay.
  const tab = window.open("", "_blank");
  try {
    const blob = await customFetch<Blob>(url, { responseType: "blob" });
    const blobUrl = URL.createObjectURL(blob);
    const canShow = blob.type.startsWith("image/") || blob.type.startsWith("text/") || blob.type === "application/pdf";
    if (tab && canShow) {
      tab.location.href = blobUrl;
    } else {
      tab?.close();
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = url.split("/").pop() ?? "file";
      link.click();
    }
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}
