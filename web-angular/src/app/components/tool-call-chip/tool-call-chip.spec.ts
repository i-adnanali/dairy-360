import { TestBed } from '@angular/core/testing';
import type { ToolCallView } from '@dairy/shared';
import { ToolCallChip } from './tool-call-chip';

const call: ToolCallView = {
  toolUseId: 't1',
  name: 'get_dispatches',
  status: 'done',
  argSummary: '{"from":"2026-12-22"}',
};

describe('ToolCallChip', () => {
  it('renders name + status and toggles the arg summary on click', () => {
    const fixture = TestBed.createComponent(ToolCallChip);
    fixture.componentRef.setInput('call', call);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.textContent).toContain('get_dispatches');
    expect(el.textContent).toContain('Success');
    expect(el.textContent).not.toContain('{"from":"2026-12-22"}');

    el.querySelector('button')!.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('{"from":"2026-12-22"}');
  });

  it('applies error styling for error status', () => {
    const fixture = TestBed.createComponent(ToolCallChip);
    fixture.componentRef.setInput('call', { ...call, status: 'error' });
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector('button')!;
    // `text-red-700` until the token migration. The literal is gone, not the
    // meaning: `danger.soft` exists precisely BECAUSE this assertion pins red-700
    // and the danger role is fixed at red-800, so the role could not express it.
    // Asserting the token rather than the hex keeps the check and lets phase 4
    // re-point the value.
    expect(button.className).toContain('text-danger-soft');
  });
});

describe('ToolCallChip — its colour says a function returned, not that it was right', () => {
  function chip(status: ToolCallView['status']) {
    const fixture = TestBed.createComponent(ToolCallChip);
    fixture.componentRef.setInput('call', { ...call, status });
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector('button')!;
    return { button: button.className, dot: button.querySelector('span')!.className };
  }

  it('is neutral when done, never success', () => {
    expect(chip('done').button).toContain('bg-surface-sunken');
    expect(chip('done').button).not.toContain('success');
    expect(chip('done').dot).not.toContain('success');
  });

  it('keeps the danger role for an error', () => {
    expect(chip('error').button).toContain('text-danger-soft');
    expect(chip('error').dot).toContain('bg-danger-dot');
  });
});
