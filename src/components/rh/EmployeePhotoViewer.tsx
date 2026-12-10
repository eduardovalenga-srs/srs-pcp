"use client";

import type { ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type EmployeePhotoViewerProps = {
  src: string;
  alt: string;
  triggerClassName: string;
  children: ReactNode;
};

/** Aciona uma visualização ampliada e acessível da foto do funcionário. */
export function EmployeePhotoViewer({
  src,
  alt,
  triggerClassName,
  children,
}: EmployeePhotoViewerProps) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className={`${triggerClassName} rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`}
          aria-label={`Ampliar ${alt}`}
          title="Ampliar foto"
        >
          {children}
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Foto do funcionário</DialogTitle>
          <DialogDescription>{alt}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[75vh] items-center justify-center overflow-hidden rounded-md bg-muted/40 p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt}
            className="max-h-[70vh] max-w-full object-contain"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
