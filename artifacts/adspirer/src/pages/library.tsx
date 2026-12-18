import { useSearch } from "wouter";
import { Images } from "lucide-react";
import { MediaLibrary } from "@/components/media-files";

/** Team library of photos, videos and files, by project. Uploading also works right inside the chat (paperclip / drag & drop). */
export default function LibraryPage() {
  const q = new URLSearchParams(useSearch()).get("q") ?? "";
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Images className="h-6 w-6" /> Library</h1>
        <p className="text-sm text-muted-foreground">
          All photos, videos and files your team uploaded, grouped by project. A photo or video is only ever used in campaigns of its own project.
          You can also attach files directly in the chat.
        </p>
      </div>
      <MediaLibrary key={q} initialQuery={q} />
    </div>
  );
}
