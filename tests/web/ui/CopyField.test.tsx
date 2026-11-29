import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CopyField from '@/components/ui/CopyField';

function installClipboard(writeText: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
}

describe('CopyField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a read-only field with the value', () => {
    render(<CopyField label="分享链接" value="https://example.com/share/1" />);

    const input = screen.getByLabelText('分享链接');
    expect(input).toHaveValue('https://example.com/share/1');
    expect(input).toHaveProperty('readOnly', true);
  });

  it('writes the value to the clipboard and switches to the copied label', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    installClipboard(writeText);
    const onCopied = vi.fn();

    render(<CopyField label="分享链接" value="https://example.com/share/1" copiedLabel="已复制" onCopied={onCopied} />);

    await user.click(screen.getByRole('button', { name: '复制' }));

    expect(writeText).toHaveBeenCalledWith('https://example.com/share/1');
    expect(onCopied).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: '已复制' })).toBeInTheDocument();
  });

  it('reports clipboard failures through onError and keeps the copy label', async () => {
    const user = userEvent.setup();
    installClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    const onCopied = vi.fn();
    const onError = vi.fn();

    render(<CopyField label="分享链接" value="https://example.com/share/1" copiedLabel="已复制" onCopied={onCopied} onError={onError} />);

    await user.click(screen.getByRole('button', { name: '复制' }));

    expect(await screen.findByRole('button', { name: '复制' })).toBeInTheDocument();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onCopied).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '已复制' })).not.toBeInTheDocument();
  });

  it('hides the copy button when showCopyButton is false', () => {
    render(<CopyField label="分享链接" value="https://example.com/share/1" showCopyButton={false} />);

    expect(screen.getByLabelText('分享链接')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('uses a custom copy label', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    installClipboard(writeText);

    render(<CopyField label="邀请链接" value="https://example.com/invite" copyLabel="拷贝" />);

    expect(screen.getByRole('button', { name: '拷贝' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '拷贝' }));
    expect(writeText).toHaveBeenCalledWith('https://example.com/invite');
  });

  it('gives an unlabeled field an accessible name from ariaLabel or copyLabel', () => {
    const { unmount } = render(<CopyField value="secret-value" ariaLabel="临时密码" copyLabel="复制" />);

    expect(screen.getByLabelText('临时密码')).toHaveValue('secret-value');
    unmount();

    render(<CopyField value="secret-value" copyLabel="复制" />);
    expect(screen.getByLabelText('复制')).toHaveValue('secret-value');
  });
});
