import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Szöveg, amelyben a http(s)-címek kattinthatók (új lapon nyílnak). A sortöréseket a szülő `ff-pre` osztálya őrzi meg. */
@Component({
  selector: 'ff-linked-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Egy sorban: a sablon szóközei az `ff-pre` miatt látszanának.
  template: `@for (p of parts(); track $index) {@if (p.link) {<a [href]="p.text" target="_blank" rel="noopener noreferrer">{{ p.text }}</a>} @else {<ng-container>{{ p.text }}</ng-container>}}`,
})
export class LinkedTextComponent {
  text = input<string | null | undefined>('');
  protected readonly parts = computed(() =>
    (this.text() || '–')
      .split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/)
      .map((text, i) => ({ text, link: i % 2 === 1 }))
      .filter((p) => p.text),
  );
}
