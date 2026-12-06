import type { SlideItem } from '../types/whiteboard';

const DB_NAME = 'tutoring-whiteboard-slides-db';
const DB_VERSION = 1;
const STORE_NAME = 'deck';
const DECK_KEY = 'current-deck';
const LOCAL_STORAGE_FALLBACK_KEY = 'tutoring-whiteboard:slides:v1';

interface StoredDeckPayload {
  slides: SlideItem[];
  currentSlideIndex: number;
}

function openSlidesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function clearLocalStorageDeck(): void {
  try {
    window.localStorage.removeItem(LOCAL_STORAGE_FALLBACK_KEY);
  } catch {
    // Ignore storage access errors.
  }
}

export async function clearSlideDeck(): Promise<void> {
  clearLocalStorageDeck();
  try {
    const db = await openSlidesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(DECK_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

export async function loadSlideDeck(): Promise<StoredDeckPayload> {
  try {
    const db = await openSlidesDb();
    const idbResult = await new Promise<StoredDeckPayload>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(DECK_KEY);

      req.onsuccess = () => {
        const result = req.result as Partial<StoredDeckPayload> | undefined;
        if (result && Array.isArray(result.slides)) {
          resolve({
            slides: result.slides,
            currentSlideIndex:
              typeof result.currentSlideIndex === 'number'
                ? result.currentSlideIndex
                : 0,
          });
        } else {
          resolve({ slides: [], currentSlideIndex: 0 });
        }
      };
      req.onerror = () => resolve({ slides: [], currentSlideIndex: 0 });
    });

    if (idbResult.slides.length > 0) {
      return idbResult;
    }
  } catch {
    // Fall back to localStorage check below.
  }

  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_FALLBACK_KEY);
    if (!raw) {
      return { slides: [], currentSlideIndex: 0 };
    }
    const parsed = JSON.parse(raw) as Partial<StoredDeckPayload>;
    if (parsed && Array.isArray(parsed.slides)) {
      return {
        slides: parsed.slides,
        currentSlideIndex:
          typeof parsed.currentSlideIndex === 'number'
            ? parsed.currentSlideIndex
            : 0,
      };
    }
  } catch {
    // Ignore parse errors.
  }

  return { slides: [], currentSlideIndex: 0 };
}

export async function saveSlideDeck(
  slides: readonly SlideItem[],
  currentSlideIndex: number,
): Promise<void> {
  if (slides.length === 0) {
    await clearSlideDeck();
    return;
  }

  const boundedIndex = Math.min(slides.length - 1, Math.max(0, currentSlideIndex));

  try {
    const db = await openSlidesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(
        {
          slides: [...slides],
          currentSlideIndex: boundedIndex,
        } satisfies StoredDeckPayload,
        DECK_KEY,
      );
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore storage failures in restricted environments.
  }

  try {
    window.localStorage.setItem(
      LOCAL_STORAGE_FALLBACK_KEY,
      JSON.stringify({
        slides: [...slides],
        currentSlideIndex: boundedIndex,
      } satisfies StoredDeckPayload),
    );
  } catch {
    // Multi-page PDFs may exceed localStorage's ~5MB limit; IndexedDB holds them cleanly.
  }
}
