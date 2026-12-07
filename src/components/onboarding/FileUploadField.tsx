import { useRef, useState, type DragEvent } from "react";
import { CheckCircle2, FileText, Loader2, RotateCcw, UploadCloud, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocumentSpec, UploadedDocument } from "@/lib/onboarding/schema";
import { uploadDocument, validateFile } from "@/lib/onboarding/upload";

interface FileUploadFieldProps {
  spec: DocumentSpec;
  submissionId: string;
  value?: UploadedDocument;
  error?: string;
  onChange: (value: UploadedDocument | undefined) => void;
  onBusyChange: (busy: boolean) => void;
}

const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function FileUploadField({ spec, submissionId, value, error, onChange, onBusyChange }: FileUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const inputId = `doc-${spec.key}`;
  const accept = spec.extensions.map((e) => `.${e}`).join(",");
  const shownError = uploadError ?? error;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    const problem = validateFile(spec.key, file);
    if (problem) return setUploadError(problem);
    setUploadError(null);
    setProgress(0);
    onBusyChange(true);
    try {
      onChange(await uploadDocument(submissionId, spec.key, file, setProgress));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed. Please try again.");
    } finally {
      setProgress(null);
      onBusyChange(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    void handleFile(e.dataTransfer.files?.[0]);
  };

  const isUploading = progress !== null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-sm font-semibold text-earth-900">
          {spec.label} <span className="font-normal text-earth-400">(optional)</span>
        </span>
        <span className="text-[11px] font-medium uppercase tracking-wider text-earth-400">
          {spec.extensions.map((e) => e.toUpperCase()).join(" · ")} · max {spec.maxBytes / 1024 / 1024} MB
        </span>
      </div>

      {value && !isUploading ? (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <CheckCircle2 className="h-5 w-5 flex-shrink-0 text-emerald-600" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-earth-900">{value.originalName}</p>
            <p className="text-xs text-earth-500">{formatBytes(value.bytes)} · uploaded securely</p>
          </div>
          <button type="button" onClick={() => inputRef.current?.click()} className="rounded-lg p-2 text-earth-500 transition-colors hover:bg-white hover:text-tribe-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tribe-blue" aria-label={`Replace ${spec.label}`}>
            <RotateCcw className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => onChange(undefined)} className="rounded-lg p-2 text-earth-500 transition-colors hover:bg-white hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500" aria-label={`Remove ${spec.label}`}>
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <label
          htmlFor={inputId}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          className={cn(
            "group flex cursor-pointer items-center gap-4 rounded-xl border-2 border-dashed px-4 py-4 transition-all duration-300",
            isDragging ? "border-tribe-blue bg-tribe-blue/5" : "border-gray-200 bg-gray-50/50 hover:border-tribe-blue/50 hover:bg-white",
            shownError && "border-red-300 bg-red-50/40",
            isUploading && "pointer-events-none",
          )}
        >
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-white text-tribe-blue shadow-sm ring-1 ring-gray-100 transition-transform duration-300 group-hover:-translate-y-0.5">
            {isUploading ? <Loader2 className="h-5 w-5 animate-spin" /> : isDragging ? <FileText className="h-5 w-5" /> : <UploadCloud className="h-5 w-5" />}
          </span>
          <span className="min-w-0 flex-1">
            {isUploading ? (
              <>
                <span className="block text-sm font-medium text-earth-900">Uploading… {progress}%</span>
                <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-gray-100">
                  <span className="block h-full rounded-full bg-tribe-blue transition-[width] duration-200" style={{ width: `${progress}%` }} />
                </span>
              </>
            ) : (
              <>
                <span className="block text-sm font-medium text-earth-900">
                  <span className="text-tribe-blue underline-offset-2 group-hover:underline">Choose a file</span> or drag it here
                </span>
                <span className="block text-xs text-earth-500">{spec.hint}</span>
              </>
            )}
          </span>
        </label>
      )}

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={accept}
        className="sr-only"
        aria-invalid={Boolean(shownError)}
        aria-describedby={shownError ? `${inputId}-error` : undefined}
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      {shownError && (
        <p id={`${inputId}-error`} role="alert" className="text-xs font-medium text-red-600">{shownError}</p>
      )}
    </div>
  );
}
