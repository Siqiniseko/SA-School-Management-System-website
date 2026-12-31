import React from "react";
import { useToast } from "@/hooks/use-toast";
import { openFile } from "@/lib/uploads";

/** Opens an uploaded file or web link, and says so if that fails. */
export function FileLink({ url, className, children }: { url: string; className?: string; children: React.ReactNode }) {
  const { toast } = useToast();
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        openFile(url).catch((e: Error) =>
          toast({ title: "Could not open the file", description: e.message, variant: "destructive" }),
        )
      }
    >
      {children}
    </button>
  );
}
