import cvModule, { type CV } from '@techstark/opencv-js';

interface EmscriptenCvModule {
  Mat?: CV['Mat'];
  onRuntimeInitialized?: (() => void) | null;
}

let cvInstancePromise: Promise<CV> | null = null;

function isPromiseLike<T>(value: unknown): value is Promise<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Singleton async loader for @techstark/opencv-js.
 * Handles both Promise-returning builds and Emscripten onRuntimeInitialized callbacks.
 */
export function loadOpenCv(): Promise<CV> {
  if (cvInstancePromise) {
    return cvInstancePromise;
  }

  cvInstancePromise = (async (): Promise<CV> => {
    try {
      const rawModule: unknown = cvModule;

      if (isPromiseLike<CV>(rawModule)) {
        return await rawModule;
      }

      const emscriptenModule = rawModule as EmscriptenCvModule;
      if (typeof emscriptenModule.Mat === 'function') {
        return rawModule as CV;
      }

      await new Promise<void>((resolve) => {
        const previousCallback = emscriptenModule.onRuntimeInitialized;
        emscriptenModule.onRuntimeInitialized = () => {
          if (typeof previousCallback === 'function') {
            previousCallback();
          }
          resolve();
        };
      });

      return rawModule as CV;
    } catch (error) {
      cvInstancePromise = null;
      throw error;
    }
  })();

  return cvInstancePromise;
}
