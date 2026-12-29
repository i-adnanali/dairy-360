import { TestBed } from '@angular/core/testing';
import { Assistant } from '../../core/assistant';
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

  function startersOn(context: string | null): string[] {
    TestBed.inject(Assistant).context.set(context);
    const fixture = TestBed.createComponent(EmptyState);
    fixture.detectChanges();
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).map(
      (b) => b.textContent!.trim(),
    );
  }

  it.each(['the herd', 'animal health', 'the evening roster', 'the milking roster',
    'the dispatch week', 'the dispatch sheet', 'the buyers', 'BD-0003'])(
    'asks three finished questions on %s, not a template about the page',
    (context) => {
      const starters = startersOn(context);
      expect(starters).toHaveLength(3);
      expect(starters, 'the page has its own').not.toEqual(startersOn(null));
      for (const s of starters) {
        expect(s).toMatch(/\?$/);
        // The location is not sent, so "this page" means nothing to the model.
        expect(s).not.toMatch(/roster|dispatch (week|sheet)|the buyers|explain what is missing|recording changes/);
      }
    },
  );

  it('names the animal in every question on its page', () => {
    for (const s of startersOn('BD-0003')) expect(s).toContain('BD-0003');
  });

  it('falls back to the general questions for a page it does not know', () => {
    expect(startersOn('somewhere new')).toEqual(startersOn(null));
  });
});
