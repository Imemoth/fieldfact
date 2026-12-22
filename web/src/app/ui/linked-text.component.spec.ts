import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { LinkedTextComponent } from './linked-text.component';

describe('LinkedTextComponent', () => {
  const render = (text: string) => {
    const f = TestBed.createComponent(LinkedTextComponent);
    f.componentRef.setInput('text', text);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  };
  it('a https-cím link lesz, a szöveg változatlan marad', () => {
    const text = 'Teendő: Javítás\nRészletek: https://r3.minicrm.hu/77784/#Project-71/720151';
    const el = render(text);
    const a = el.querySelectorAll('a');
    expect(a).toHaveLength(1);
    expect(a[0].getAttribute('href')).toBe('https://r3.minicrm.hu/77784/#Project-71/720151');
    expect(a[0].target).toBe('_blank');
    expect(el.textContent).toBe(text);
  });
  it('a mondatvégi írásjel nem része a linknek; más sémából nem lesz link', () => {
    expect(render('Lásd: https://pelda.hu/a.').querySelector('a')!.getAttribute('href')).toBe('https://pelda.hu/a');
    expect(render('javascript:alert(1)').querySelector('a')).toBeNull();
    expect(render('').textContent).toBe('–');
  });
});
