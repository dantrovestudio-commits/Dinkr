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
});
