import { useParams } from 'react-router';

/** Reads a positive integer route param; null when missing or malformed. */
export function useIdParam(name: string): number | null {
  const raw = useParams()[name];
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 ? id : null;
}
