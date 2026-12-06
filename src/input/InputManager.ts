import { InputState } from '../types';

export interface InputCallbacks {
  onResetCheckpoint: () => void;
  onRestartLap: () => void;
  onToggleCamera: () => void;
  onToggleMinimap: () => void;
  onCycleSpectate: () => void;
  onQuickSave: () => void;
  onQuickLoad: () => void;
  onTeleportCheckpoint: (cpNumber: number) => void;
  onFirstInteraction: () => void;
}

export class InputManager {
  private keys = new Set<string>();
  private callbacks: InputCallbacks;
  private interacted = false;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointerdown', this.handlePointerDown, { passive: true });
  }

  private isTypingInInput(): boolean {
    const active = document.activeElement;
    if (active) {
      const tag = active.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (active as HTMLElement).isContentEditable) {
        return true;
      }
    }
    const backupModal = document.getElementById('backup-modal');
    return Boolean(backupModal && !backupModal.classList.contains('hidden'));
  }

  private triggerFirstInteraction(): void {
    if (!this.interacted) {
      this.interacted = true;
      this.callbacks.onFirstInteraction();
    }
  }

  private handlePointerDown = (): void => {
    this.triggerFirstInteraction();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.triggerFirstInteraction();

    if (this.isTypingInInput()) {
      return;
    }

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space' ||
      code === 'Backspace' ||
      code === 'Tab'
    ) {
      e.preventDefault();
    }

    if (!e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (code === 'Tab') {
        this.callbacks.onCycleSpectate();
        return;
      }
      if (code === 'KeyR') {
        this.callbacks.onResetCheckpoint();
        return;
      }
      if (code === 'Backspace') {
        this.callbacks.onRestartLap();
        return;
      }
      if (code === 'KeyC') {
        this.callbacks.onToggleCamera();
        return;
      }
      if (code === 'KeyM') {
        this.callbacks.onToggleMinimap();
        return;
      }
      if (code === 'KeyG') {
        this.callbacks.onQuickSave();
        return;
      }
      if (code === 'KeyF') {
        this.callbacks.onQuickLoad();
        return;
      }
      if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3' || code === 'Digit4') {
        this.callbacks.onTeleportCheckpoint(Number(code.charAt(5)));
        return;
      }
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
  };

  public getState(): InputState {
    if (this.isTypingInInput()) {
      return { throttle: 0, brake: 0, steer: 0 };
    }

    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;

    return {
      throttle: up,
      brake: down,
      steer: right - left,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pointerdown', this.handlePointerDown);
  }
}
