import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MkdirDialog } from '@/components/browse/BrowseDialogs';

describe('MkdirDialog', () => {
  it('associates a create failure with the name field and announces it inside the dialog', () => {
    render(
      <MkdirDialog
        open
        value="照片"
        creating={false}
        error="同名文件或文件夹已存在。"
        onChange={vi.fn()}
        onClose={vi.fn()}
        onCreate={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('文件夹名称');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('同名文件或文件夹已存在。');
    expect(screen.getByRole('alert')).toHaveTextContent('同名文件或文件夹已存在。');
  });

  it('keeps the field valid when no error is reported', () => {
    render(<MkdirDialog open value="" creating={false} onChange={vi.fn()} onClose={vi.fn()} onCreate={vi.fn()} />);

    expect(screen.getByLabelText('文件夹名称')).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
