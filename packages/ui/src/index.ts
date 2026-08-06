import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Junta classes resolvendo conflitos do Tailwind. Base do shadcn/ui. */
export function cn(...entradas: ClassValue[]): string {
  return twMerge(clsx(entradas))
}
