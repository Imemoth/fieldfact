import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { CatalogRepository, StaffRepository } from '../../core/ports';
import { UI } from '../../ui/ui';
import { PageHeaderComponent } from '../../ui/page-header.component';

@Component({
  selector: 'ff-technician-list-page',
  imports: [RouterLink, PageHeaderComponent, ...UI],
  template: `
    <div class="container ff-main">
      <ff-page-header title="Technikusok" description="Új technikust az adminisztrátor hív meg „technikus” szerepkörrel; itt a területeit, kompetenciáit, munkaidejét és távolléteit kezelheted." />
      @if (techs() === undefined) { <ff-loading /> }
      @else {
        <div class="table-responsive ff-card p-0">
          <table class="table align-middle mb-0">
            <thead><tr><th>Név</th><th>Területek</th><th>Kompetenciák</th><th>Állapot</th></tr></thead>
            <tbody>
              @for (t of techs(); track t.uid) {
                <tr>
                  <td><a [routerLink]="['/technikusok', t.uid]" class="fw-semibold">{{ t.displayName }}</a></td>
                  <td class="small">{{ names(t.areaIds, areaNames()) }}</td>
                  <td class="small">{{ names(t.skillIds, skillNames()) }}</td>
                  <td>@if (t.active) { <span class="badge ff-badge-ok">Aktív</span> } @else { <span class="badge ff-badge-off">Letiltva</span> }</td>
                </tr>
              } @empty { <tr><td colspan="4" class="ff-muted">Nincs technikus.</td></tr> }
            </tbody>
          </table>
        </div>
      }
    </div>
  `,
})
export class TechnicianListPage {
  private readonly staff = inject(StaffRepository);
  private readonly catalog = inject(CatalogRepository);
  protected readonly techs = toSignal(this.staff.technicians());
  private readonly areas = toSignal(this.catalog.areas(), { initialValue: [] });
  private readonly skills = toSignal(this.catalog.skills(), { initialValue: [] });
  protected readonly areaNames = computed(() => Object.fromEntries(this.areas().map((a) => [a.id, a.name])));
  protected readonly skillNames = computed(() => Object.fromEntries(this.skills().map((a) => [a.id, a.name])));
  names(ids: string[], map: Record<string, string>) {
    return ids.map((i) => map[i] ?? i).join(', ') || '–';
  }
}
