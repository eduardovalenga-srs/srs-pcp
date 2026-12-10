"use client";

import type { ReactNode } from "react";
import { useState } from "react";

import { EmployeePhotoViewer } from "@/components/rh/EmployeePhotoViewer";

type EmployeeAllocationPhotoProps = {
  employeeName: string;
  photoUrl?: string | null;
  fallback: ReactNode;
};

/** Foto do ocupante antes do nome da posição; preserva o ícone se não houver foto. */
export function EmployeeAllocationPhoto({
  employeeName,
  photoUrl,
  fallback,
}: EmployeeAllocationPhotoProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!photoUrl || failedUrl === photoUrl) return fallback;

  return (
    <EmployeePhotoViewer
      src={photoUrl}
      alt={`Foto de ${employeeName}`}
      triggerClassName="h-7 w-7 shrink-0 cursor-zoom-in"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photoUrl}
        alt=""
        className="h-7 w-7 rounded-full border object-cover"
        loading="lazy"
        onError={() => setFailedUrl(photoUrl)}
      />
    </EmployeePhotoViewer>
  );
}
