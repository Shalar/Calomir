/**
 * Purpose: Shared loading/acting helper for admin pages.
 * Responsibilities: Load a resource, expose reload, and run actions that report errors and reload afterwards:
 *                   act() shows the error on the page, attempt() hands it back (for dialogs, which show it inside).
 * Public APIs: useResource, Resource
 * Dependencies: react, ../api/http
 */
import { useCallback, useEffect, useState } from "react";
import { errorText } from "../api/http.js";

export interface Resource<T> {
  readonly data: T | undefined;
  readonly error: string | undefined;
  readonly reload: () => Promise<void>;
  readonly act: (work: () => Promise<unknown>) => Promise<boolean>;
  /** Runs the work, reloads, and returns the error message (undefined when it worked). */
  readonly attempt: (work: () => Promise<unknown>) => Promise<string | undefined>;
}

export function useResource<T>(load: () => Promise<T>): Resource<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const reload = useCallback(async (): Promise<void> => {
    try {
      setData(await load());
    } catch (caught: unknown) {
      setError(errorText(caught));
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);
  const act = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    setError(undefined);
    try {
      await work();
      return true;
    } catch (caught: unknown) {
      setError(errorText(caught));
      return false;
    } finally {
      await reload();
    }
  }, [reload]);
  const attempt = useCallback(async (work: () => Promise<unknown>): Promise<string | undefined> => {
    try {
      await work();
      return undefined;
    } catch (caught: unknown) {
      return errorText(caught);
    } finally {
      await reload();
    }
  }, [reload]);
  return { data, error, reload, act, attempt };
}
