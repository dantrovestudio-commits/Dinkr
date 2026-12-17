import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import UpdateBanner, { type UpdateBannerProps } from '../../src/components/UpdateBanner';

function render(overrides: Partial<UpdateBannerProps> = {}): string {
  const props: UpdateBannerProps = {
    workActive: false,
    workLabel: 'match',
    criticalWritePending: false,
    confirming: false,
    onConfirm: vi.fn(),
    onCancelConfirm: vi.fn(),
    onUpdateNow: vi.fn(),
    onDismiss: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(createElement(UpdateBanner, props));
}

describe('PWA update banner safety (PRD §14.6)', () => {
  it('asks for confirmation first and never offers an immediate reload', () => {
    const html = render();
    expect(html).toContain('Update available');
    expect(html).toContain('Update now');
    expect(html).not.toContain('Reload &amp; update');
    expect(html).toContain('aria-label="Dismiss update"');
  });

  it('shows the second-step reload confirmation only after the host opts in', () => {
    const html = render({ confirming: true });
    expect(html).toContain('Reload &amp; update');
    expect(html).toContain('Cancel');
    expect(html).toContain('Make sure any work in progress is saved first');
    expect(html).not.toContain('>Update now<');
  });

  it('defers activation while a match is active, even after a previous confirmation', () => {
    const html = render({ workActive: true, workLabel: 'match', confirming: true });
    expect(html).toContain('Finish match to update');
    expect(html).toContain('disabled');
    expect(html).toMatch(/A match is still in progress/);
    expect(html).not.toContain('Reload &amp; update');
    expect(html).not.toContain('Update now');
  });

  it('defers activation while a critical write is pending', () => {
    const html = render({ criticalWritePending: true });
    expect(html).toContain('Saving…');
    expect(html).toContain('disabled');
    expect(html).toMatch(/A save is still being written/);
    expect(html).not.toContain('Update now');
    expect(html).not.toContain('Reload &amp; update');
  });

  it('explains when another tab is blocking activation and offers only a cancel', () => {
    const html = render({
      waiting: true,
      blockers: [{ tabId: 'tab-2', reason: 'match', workLabel: 'match' }],
    });
    expect(html).toContain('Update available');
    expect(html).toMatch(/Waiting for a match in progress in another Dinkr tab/);
    expect(html).toMatch(/not reloaded until its work is safe/);
    expect(html).toContain('Cancel');
    expect(html).not.toContain('Reload &amp; update');
    expect(html).not.toContain('>Update now<');
  });

  it('describes a restore held by another tab without naming anything sensitive', () => {
    const html = render({
      waiting: true,
      blockers: [{ tabId: 'tab-3', reason: 'restore', workLabel: null }],
    });
    expect(html).toMatch(/a restore in progress/);
    expect(html).not.toContain('tab-3');
  });

  it('shows applying state while activation is in flight', () => {
    const html = render({ activating: true });
    expect(html).toContain('Applying the update…');
    expect(html).toContain('Updating…');
    expect(html).not.toContain('Reload &amp; update');
  });

  it('offers an explicit reload after an update activated during active work', () => {
    const html = render({ activatedDeferred: true, workActive: true });
    expect(html).toContain('Update installed');
    expect(html).toMatch(/Finish or leave it, then reload/);
    expect(html).toContain('Reload now');
    expect(html).toContain('disabled');
  });

  it('enables the deferred reload once work is safe', () => {
    const html = render({ activatedDeferred: true });
    expect(html).toContain('Reload now');
    expect(html).not.toContain('disabled');
  });

  it('reports coordination failure instead of pretending the update will apply', () => {
    const html = render({
      coordinationError: "Dinkr can't coordinate this update with its other tabs, so it was not applied automatically.",
      onRetry: vi.fn(),
    });
    expect(html).toContain('Update paused');
    expect(html).toMatch(/coordinate this update/);
    expect(html).toContain('Try again');
    expect(html).not.toContain('Reload &amp; update');
    expect(html).not.toContain('>Update now<');
  });
});
