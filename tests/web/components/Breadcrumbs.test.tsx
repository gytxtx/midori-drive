import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import Breadcrumbs from '@/components/Breadcrumbs';
import type { Space } from '@/types';

function CrumbTrail({ space = 'public', accountId }: { space?: Space; accountId?: string }) {
  const path = useParams()['*'] ?? '';
  return <Breadcrumbs path={path} space={space} accountId={accountId} />;
}

function TestRoutes({ space = 'public', accountId }: { space?: Space; accountId?: string }) {
  const location = useLocation();
  return (
    <>
      <div data-testid="location">{location.pathname + location.search}</div>
      <Routes>
        <Route path="/browse/*" element={<CrumbTrail space={space} accountId={accountId} />} />
        <Route path="/" element={<CrumbTrail space={space} accountId={accountId} />} />
        <Route path="/private/*" element={<CrumbTrail space="private" accountId={accountId} />} />
      </Routes>
    </>
  );
}

function renderCrumbs(url: string, props: { space?: Space; accountId?: string } = {}) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <TestRoutes {...props} />
    </MemoryRouter>,
  );
}

describe('Breadcrumbs navigation', () => {
  it('keeps every intermediate directory available and focuses the current crumb after navigation', async () => {
    const user = userEvent.setup();
    renderCrumbs('/browse/A/middle/leaf');

    expect(document.body).toHaveFocus();
    expect(screen.getByRole('link', { name: 'A' })).toHaveAttribute('href', '/browse/A');
    expect(screen.getByRole('link', { name: 'middle' })).toHaveAttribute('href', '/browse/A/middle');
    expect(screen.getByText('leaf')).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('link', { name: 'middle' }));

    await waitFor(() => expect(screen.getByText('middle')).toHaveFocus());
    expect(screen.getByText('middle')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByText('leaf')).not.toBeInTheDocument();
  });

  it('scrolls the current crumb into view without scrolling the page through focus', async () => {
    const user = userEvent.setup();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const scrollIntoView = vi.mocked(HTMLElement.prototype.scrollIntoView);
    scrollIntoView.mockClear();
    renderCrumbs('/browse/A/B/C');

    await user.click(screen.getByRole('link', { name: 'B' }));

    const currentCrumb = await screen.findByText('B');
    await waitFor(() => expect(currentCrumb).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it('returns to the root and focuses the root crumb', async () => {
    const user = userEvent.setup();
    renderCrumbs('/browse/A/B');

    await user.click(screen.getByRole('link', { name: '公开区' }));

    await waitFor(() => expect(screen.getByText('公开区')).toHaveFocus());
    expect(screen.getByText('公开区')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('location')).toHaveTextContent('/');
  });

  it('encodes path segments and preserves the administrator account scope', () => {
    renderCrumbs('/private/A%20one/%23hash', { accountId: 'account/one' });

    expect(screen.getByRole('link', { name: 'A one' })).toHaveAttribute('href', '/private/A%20one?account=account%2Fone');
    expect(screen.getByText('#hash')).toHaveAttribute('aria-current', 'page');
  });
});
