import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PreviewDialog from '@/components/PreviewDialog';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PreviewDialog CSV table', () => {
  it('renders CSV rows with MUI table semantics and can switch to raw text', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('名称,数量\n苹果,3')));

    render(<PreviewDialog file={{ name: 'data.csv', size: 24, contentType: 'text/csv' }} onClose={vi.fn()} />);

    const table = await screen.findByRole('table', { name: 'CSV 表格' });
    expect(table).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '名称' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '苹果' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '3' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '原文' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(/名称,数量/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '表格' })).toBeInTheDocument();
  });
});
