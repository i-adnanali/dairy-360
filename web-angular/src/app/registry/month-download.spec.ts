import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { WorkbookCheck } from '@dairy/shared';
import { ApiError, RegistryApi } from './api';
import { MonthDownload } from './month-download/month-download';

const LABELS: Record<string, string> = { '2026-09': 'September 2026', '2026-10': 'October 2026', '2026-11': 'November 2026' };
function answer(q: Record<string, string>, more: Partial<WorkbookCheck> = {}): WorkbookCheck {
  const month = q['month'] ?? '2026-10', all = q['range'] === 'all';
  return {
    month, range: all ? 'all' : 'month', label: all ? 'September to November 2026' : LABELS[month], allLabel: 'September to November 2026',
    firstMonth: '2026-09', currentMonth: '2026-11', inProgress: month === '2026-11',
    filename: all ? 'dairy-360-2026-09-to-2026-11.xlsx' : `dairy-360-${month}.xlsx`,
    open: [`Open in ${month}${all ? ' and before' : ''}`], noRecord: [], ...more,
  };
}
type Query = Record<string, string>;
const settle = async (f: { detectChanges(): void }) => {
  await new Promise((r) => setTimeout(r, 0));
  f.detectChanges();
};
async function mount(
  opts: { month?: string | null; check?: (q: Query) => Promise<WorkbookCheck>; file?: (q: Query) => Promise<Blob> } = {},
) {
  const check = vi.fn(opts.check ?? (async (q: Query) => answer(q)));
  const file = vi.fn(opts.file ?? (async () => new Blob(['x'])));
  const close = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: RegistryApi, useValue: { workbookCheck: check, workbookFile: file } },
      { provide: DIALOG_DATA, useValue: { month: opts.month ?? null } },
      { provide: DialogRef, useValue: { close } },
    ],
  });
  const f = TestBed.createComponent(MonthDownload);
  f.detectChanges();
  await settle(f);
  const el = f.nativeElement as HTMLElement;
  const button = (text: string) =>
    [...el.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().startsWith(text))!;
  const press = async (text: string) => {
    button(text).click();
    f.detectChanges();
    await settle(f);
  };
  const pick = async (value: 'month' | 'all') => {
    el.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click();
    f.detectChanges();
    await settle(f);
  };
  return { f, el, check, file, close, button, press, pick, blocked: (text: string) => button(text).getAttribute('aria-disabled') === 'true' };
}

describe('Download a month', () => {
  const saved: string[] = [];
  beforeEach(() => {
    saved.length = 0;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); TestBed.resetTestingModule(); });

  it('shows the month, the open items and what has no record', async () => {
    const m = await mount({ check: async (q) => answer(q, { open: ['1 feed purchase has no price', 'Second'], noRecord: ['crop costs', 'health'] }) });
    expect(m.check.mock.calls[0][0]).toEqual({ range: 'month' });
    expect(m.el.querySelector('h2')?.textContent).toContain('Download a month');
    expect(m.el.querySelector('[data-role="month"]')?.textContent?.trim()).toBe('October 2026');
    expect([...m.el.querySelectorAll('[data-role="open"] li')].map((l) => l.textContent?.trim())).toEqual(['1 feed purchase has no price', 'Second']);
    expect(m.el.textContent).toContain('Still open');
    expect(m.el.textContent).toContain('No record this month of: crop costs, health');
    expect(m.el.textContent).toContain('Includes staff wages.');
    expect(m.blocked('Download Excel')).toBe(false);
  });
  it('says so when nothing is open', async () => {
    const m = await mount({ check: async (q) => answer(q, { open: [] }) });
    expect(m.el.textContent).toContain('Nothing is missing that the app can see.');
    expect(m.el.textContent).not.toContain('Still open');
    expect(m.el.textContent).not.toContain('No record');
  });
  it('opens on the month it was given, and marks the current one so far', async () => {
    const m = await mount({ month: '2026-11' });
    expect(m.check.mock.calls[0][0]).toEqual({ range: 'month', month: '2026-11' });
    expect(m.el.querySelector('[data-role="month"]')?.textContent).toContain('November 2026, so far');
  });
  it('stops the arrows at the first month and the current month', async () => {
    const m = await mount();
    await m.press('Previous month');
    expect(m.check.mock.calls.at(-1)?.[0]).toEqual({ range: 'month', month: '2026-09' });
    expect(m.blocked('Previous month')).toBe(true);
    const calls = m.check.mock.calls.length;
    await m.press('Previous month');
    expect(m.check.mock.calls.length).toBe(calls);
    await m.press('Next month');
    await m.press('Next month');
    expect(m.el.querySelector('[data-role="month"]')?.textContent).toContain('November 2026');
    expect(m.blocked('Next month')).toBe(true);
  });
  it('ignores a slow answer for a month already left', async () => {
    let slow: (c: WorkbookCheck) => void = () => undefined;
    const m = await mount({ check: (q) => (q['month'] === '2026-11' ? new Promise((r) => (slow = r)) : Promise.resolve(answer(q))) });
    await m.press('Next month');
    expect(m.el.textContent).toContain('Checking');
    expect(m.el.textContent).not.toContain('Open in 2026-10');
    await m.press('Previous month');
    expect(m.el.textContent).toContain('Open in 2026-10');
    slow(answer({ month: '2026-11', range: 'month' }));
    await settle(m.f);
    expect(m.el.textContent).toContain('Open in 2026-10');
    expect(m.el.textContent).not.toContain('Open in 2026-11');
    await m.press('Download Excel');
    expect(m.file.mock.calls).toEqual([[{ range: 'month', month: '2026-10' }]]);
  });
  it('keeps Download off while checking, and asks for the file once on a double click', async () => {
    let check: (c: WorkbookCheck) => void = () => undefined, file: (b: Blob) => void = () => undefined;
    const m = await mount({ check: () => new Promise((r) => (check = r)), file: () => new Promise((r) => (file = r)) });
    expect(m.blocked('Download Excel')).toBe(true);
    await m.press('Download Excel');
    expect(m.file).not.toHaveBeenCalled();
    check(answer({}));
    await settle(m.f);
    m.button('Download Excel').click();
    m.button('Download Excel').click();
    m.f.detectChanges();
    expect(m.button('Making the file…')).toBeTruthy();
    expect(m.file).toHaveBeenCalledTimes(1);
    expect(m.blocked('Previous month')).toBe(true);
    file(new Blob(['x']));
    await settle(m.f);
    expect(m.close).toHaveBeenCalledTimes(1);
  });
  it('asks again when Everything is chosen, and names its months', async () => {
    const m = await mount({ check: async (q) => answer(q, { noRecord: ['health'] }) });
    await m.pick('all');
    expect(m.check.mock.calls.at(-1)?.[0]).toEqual({ range: 'all', month: '2026-10' });
    expect(m.el.querySelector<HTMLInputElement>('input[value="all"]')?.checked).toBe(true);
    expect([m.blocked('Previous month'), m.blocked('Next month')]).toEqual([true, true]);
    expect(m.el.querySelector('[data-role="month"]')?.textContent?.trim()).toBe('September to November 2026');
    expect(m.el.textContent).toContain('No record in that time of: health');
    await m.press('Download Excel');
    expect(m.file.mock.calls[0][0]).toEqual({ range: 'all', month: '2026-10' });
    expect(saved).toEqual(['dairy-360-2026-09-to-2026-11.xlsx']);
  });
  it('saves under the name the server gave, then closes', async () => {
    const m = await mount();
    await m.press('Download Excel');
    expect(saved).toEqual(['dairy-360-2026-10.xlsx']);
    expect(m.close).toHaveBeenCalledTimes(1);
  });
  it('does not save a file that arrives after Cancel', async () => {
    let file: (b: Blob) => void = () => undefined;
    const m = await mount({ file: () => new Promise((r) => (file = r)) });
    await m.press('Download Excel');
    m.f.destroy();
    file(new Blob(['x']));
    await new Promise((r) => setTimeout(r, 0));
    expect(saved).toEqual([]);
  });
  it('stays open with the reason and a Retry when the check fails', async () => {
    let fail = true;
    const m = await mount({ check: async (q) => { if (fail) throw new ApiError({ error: 'network_unreachable', message: 'Could not reach the server. Is it running?' }, false); return answer(q); } });
    expect(m.el.querySelector('[role="alert"]')?.textContent).toContain('Could not reach the server');
    expect(m.blocked('Download Excel')).toBe(true);
    fail = false;
    document.body.append(m.el);
    await m.press('Retry');
    // Retry has gone. Focus left on nothing would let "[" move the page behind.
    expect(document.activeElement).toBe(m.button('Download Excel'));
    m.el.remove();
    expect(m.el.querySelector('[role="alert"]')).toBeNull();
    expect(m.el.textContent).toContain('Open in 2026-10');
    expect(m.close).not.toHaveBeenCalled();
  });
  it('stays open with the reason and a Retry when the file fails', async () => {
    let fail = true;
    const m = await mount({ file: async () => { if (fail) throw new Error('The server failed'); return new Blob(['x']); } });
    await m.press('Download Excel');
    expect(m.el.querySelector('[role="alert"]')?.textContent).toContain('The server failed');
    expect(m.close).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
    fail = false;
    await m.press('Retry');
    expect(m.file).toHaveBeenCalledTimes(2);
    expect(saved).toEqual(['dairy-360-2026-10.xlsx']);
  });
  it('opens as a labelled dialog that can be closed', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: RegistryApi, useValue: { workbookCheck: async (q: Query) => answer(q), workbookFile: vi.fn() } }] });
    const ref = MonthDownload.open(TestBed.inject(Dialog), null);
    await new Promise((r) => setTimeout(r, 0));
    const box = document.querySelector('[role="dialog"]')!;
    expect(box.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(box.getAttribute('aria-labelledby')!)?.textContent).toContain('Download a month');
    [...box.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    ref.close();
  });
});

describe('the workbook requests', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('reads the refusal inside a failed file request', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const failed = TestBed.inject(RegistryApi).workbookFile({ range: 'month', month: '2026-08' }).catch((e: unknown) => e);
    const r = TestBed.inject(HttpTestingController).expectOne((q) => q.url === '/api/registry/workbook');
    expect([r.request.params.get('month'), r.request.responseType]).toEqual(['2026-08', 'blob']);
    r.flush(new Blob([JSON.stringify({ error: 'invalid_payload', message: 'There are no records before September 2026.' })]), { status: 400, statusText: 'Bad Request' });
    const e = (await failed) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.message).toBe('There are no records before September 2026.');
    expect(e.isRefusal).toBe(true);
  });
  it('still explains a failure that is not a refusal', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const failed = TestBed.inject(RegistryApi).workbookFile({ range: 'month' }).catch((e: unknown) => e);
    TestBed.inject(HttpTestingController).expectOne('/api/registry/workbook?range=month').flush(new Blob(['<html>']), { status: 500, statusText: 'x' });
    expect(((await failed) as ApiError).message).toContain('HTTP 500');
  });
});
