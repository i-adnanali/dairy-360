import { TestBed } from '@angular/core/testing';
import { EmptyState } from './empty-state';

describe('EmptyState', () => {
  it('renders the three starter prompts and emits the picked one', () => {
    const fixture = TestBed.createComponent(EmptyState);
    fixture.detectChanges();
    const buttons = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    );
    expect(buttons).toHaveLength(3);

    let picked: string | undefined;
    fixture.componentInstance.pick.subscribe((v) => (picked = v));
    buttons[0].click();
    expect(picked).toBe(buttons[0].textContent?.trim());
  });

  it('suggests only questions the real records can answer', () => {
    const fixture = TestBed.createComponent(EmptyState);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Who owes me money for milk, and how much?');
    // The sample herd's group, and a record change the assistant cannot make.
    expect(text).not.toMatch(/Kundi|Log this|propose record changes/);
  });
});
