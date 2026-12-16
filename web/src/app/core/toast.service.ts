import { Injectable, signal } from '@angular/core';

export interface Toast {
  id: number;
  kind: 'success' | 'danger' | 'info';
  text: string;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);
  private seq = 0;
  show(text: string, kind: Toast['kind'] = 'success', ms = 5000) {
    const t = { id: ++this.seq, kind, text };
    this.toasts.update((l) => [...l, t]);
    setTimeout(() => this.dismiss(t.id), ms);
  }
  dismiss(id: number) {
    this.toasts.update((l) => l.filter((t) => t.id !== id));
  }
}
