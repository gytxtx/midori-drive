import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import EmptyState from '@/components/ui/EmptyState';

describe('EmptyState', () => {
  it('renders the title, description, actions, and icon', () => {
    render(
      <EmptyState
        icon={<svg role="img" aria-label="空状态图标" />}
        title="暂无文件"
        description="上传文件后会显示在这里。"
        actions={<button type="button">上传文件</button>}
      />,
    );

    expect(screen.getByRole('heading', { name: '暂无文件' })).toBeInTheDocument();
    expect(screen.getByText('上传文件后会显示在这里。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上传文件' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '空状态图标' })).toBeInTheDocument();
  });

  it('omits the description when it is not provided', () => {
    const { container } = render(<EmptyState icon={<svg role="img" aria-label="空状态图标" />} title="暂无文件" />);

    expect(screen.getByRole('heading', { name: '暂无文件' })).toBeInTheDocument();
    // Only the title contributes text; the icon is a decorative SVG and no description paragraph is rendered.
    expect(container.textContent).toBe('暂无文件');
  });

  it('omits the action row when actions are not provided', () => {
    render(<EmptyState icon={<svg role="img" aria-label="空状态图标" />} title="暂无文件" description="还没有内容。" />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('还没有内容。')).toBeInTheDocument();
  });
});
