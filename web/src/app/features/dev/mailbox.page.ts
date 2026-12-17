import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { formatDateTimeHu } from '@shared';
import { DevMailboxApi, type DevMail, type DevMailSummary } from '../../core/ports';
import { errorText } from '../../core/errors';
import { UI, base64ToBlob, downloadBlob } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

/** Helyi levélnézet – csak emulátoros futásnál (D-11). Valódi címzett nem kap levelet. */
@Component({
  selector: 'ff-mailbox-page',
  imports: [PageHeaderComponent, ...UI],
  template: `
    <div class="container-fluid ff-main">
      <div class="ff-test-surface ff-mailbox">
      <div class="ff-test-banner ff-mailbox-banner" role="note" data-testid="test-banner">
        <i class="bi bi-cone-striped" aria-hidden="true"></i>
        <span>Tesztfelület – a levelek nem kerülnek kézbesítésre</span>
      </div>
      <ff-page-header title="Helyi levélnézet" description="A rendszer által előállított levelek helyi másolata (emulátoros futás). Valódi címzett nem kap levelet.">
        <button type="button" class="btn btn-ff" (click)="load()"><i class="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Frissítés</button>
      </ff-page-header>
      @if (!api.enabled) { <ff-error text="A levélnézet csak helyi (emulátoros) futtatásnál érhető el." /> }
      @else if (error()) { <ff-error [text]="error()!" [retryable]="true" (retry)="load()" /> }
      @else if (list() === null) { <ff-loading /> }
      @else {
        <div class="row g-3">
          <div class="col-lg-4">
            <div class="list-group" role="listbox" aria-label="Levelek">
              @for (m of list(); track m.id) {
                <button type="button" class="list-group-item list-group-item-action" [class.active]="m.id === current()?.id" (click)="open(m.id)">
                  <div class="small">{{ when(m.createdAt) }} · {{ m.to }}</div>
                  <div class="fw-semibold">{{ m.subject }}</div>
                  @if (m.attachments.length) { <div class="small"><i class="bi bi-paperclip" aria-hidden="true"></i> {{ m.attachments[0].filename }}</div> }
                </button>
              } @empty { <ff-empty text="Még nincs levél." /> }
            </div>
          </div>
          <div class="col-lg-8">
            @if (current(); as c) {
              <div class="ff-card">
                <dl class="ff-kv small mb-2"><dt>Címzett</dt><dd data-testid="mail-to">{{ c.to }}</dd><dt>Tárgy</dt><dd>{{ c.subject }}</dd><dt>Időpont</dt><dd>{{ when(c.createdAt) }}</dd></dl>
                @if (links().length) {
                  <div class="mb-2"><span class="small fw-semibold">Linkek: </span>
                    @for (l of links(); track l) { <a class="d-block small text-break" [href]="l" data-testid="mail-link">{{ l }}</a> }
                  </div>
                }
                @for (a of c.attachments; track a.filename) {
                  <button type="button" class="btn btn-sm btn-ff mb-2 me-2" (click)="download(a)">Melléklet letöltése: {{ a.filename }}</button>
                }
                <iframe title="Levél tartalma" class="w-100 border rounded ff-mail-frame" style="height: 560px" [srcdoc]="html()" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>
              </div>
            } @else { <p class="ff-muted">Válassz levelet a listából.</p> }
          </div>
        </div>
      }
      </div>
    </div>
  `,
})
export class MailboxPage implements OnInit {
  protected readonly api = inject(DevMailboxApi);
  private readonly sanitizer = inject(DomSanitizer);
  protected readonly list = signal<DevMailSummary[] | null>(null);
  protected readonly current = signal<DevMail | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly links = computed(() => [...new Set((this.current()?.text ?? '').match(/https?:\/\/\S+/g) ?? [])]);
  protected readonly html = computed(() => this.sanitizer.bypassSecurityTrustHtml(this.current()?.html ?? ''));
  protected when = (ms: number | null) => (ms ? formatDateTimeHu(ms) : '–');

  ngOnInit() {
    if (this.api.enabled) this.load();
  }
  async load() {
    this.error.set(null);
    try {
      this.list.set(await this.api.list());
    } catch (e) {
      this.error.set(errorText(e));
    }
  }
  async open(id: string) {
    try {
      this.current.set(await this.api.get(id));
    } catch (e) {
      this.error.set(errorText(e));
    }
  }
  download(a: { filename: string; contentType?: string; contentBase64?: string }) {
    if (!a.contentBase64) return;
    downloadBlob(base64ToBlob(a.contentBase64, a.contentType ?? 'application/octet-stream'), a.filename);
  }
}
