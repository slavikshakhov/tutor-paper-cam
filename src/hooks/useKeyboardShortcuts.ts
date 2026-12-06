import { useEffect } from 'react';
import {
  VIRTUAL_INK_ORDER,
  type VirtualInkColor,
  type WorkspaceMode,
} from '../types/whiteboard';

export interface UseKeyboardShortcutsOptions {
  activeInkColor: VirtualInkColor;
  onSelectInkColor: (color: VirtualInkColor) => void;
  onClearPage: () => void;
  onToggleTextMode: () => void;
  workspaceMode: WorkspaceMode;
  onPrevSlide: () => void;
  onNextSlide: () => void;
  onClearReveal: () => void;
  enabled?: boolean;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

export function useKeyboardShortcuts({
  activeInkColor,
  onSelectInkColor,
  onClearPage,
  onToggleTextMode,
  workspaceMode,
  onPrevSlide,
  onNextSlide,
  onClearReveal,
  enabled = true,
}: UseKeyboardShortcutsOptions): void {
  useEffect(() => {
    if (!enabled) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isEditableElement(event.target)) {
        return;
      }

      switch (event.key) {
        case '1':
          onSelectInkColor('black');
          break;
        case '2':
          onSelectInkColor('red');
          break;
        case '3':
          onSelectInkColor('blue');
          break;
        case '4':
          onSelectInkColor('green');
          break;
        case '`': {
          const currentIndex = VIRTUAL_INK_ORDER.indexOf(activeInkColor);
          const nextIndex = (currentIndex + 1) % VIRTUAL_INK_ORDER.length;
          onSelectInkColor(VIRTUAL_INK_ORDER[nextIndex]);
          break;
        }
        case 'Backspace':
        case 'Delete':
          event.preventDefault();
          onClearPage();
          break;
        case 'c':
        case 'C':
          onClearPage();
          break;
        case 't':
        case 'T':
          onToggleTextMode();
          break;
        case 'ArrowLeft':
          if (workspaceMode === 'slides') {
            event.preventDefault();
            onPrevSlide();
          }
          break;
        case 'ArrowRight':
          if (workspaceMode === 'slides') {
            event.preventDefault();
            onNextSlide();
          }
          break;
        case 'Escape':
          onClearReveal();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    activeInkColor,
    onSelectInkColor,
    onClearPage,
    onToggleTextMode,
    workspaceMode,
    onPrevSlide,
    onNextSlide,
    onClearReveal,
    enabled,
  ]);
}
