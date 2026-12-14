import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Editor, type TextHandle } from './Editor';

beforeAll(() => {
  // ProseMirror measures where the text is, and jsdom draws nothing.
  const nowhere = () => new DOMRect();
  Range.prototype.getBoundingClientRect = nowhere;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  document.elementFromPoint = () => null;
});

function start(html = '<p>Hello there</p>') {
  const handle = createRef<TextHandle>();
  const onChange = vi.fn<(html: string) => void>();
  const onFiles = vi.fn();
  render(
    <TooltipProvider>
      <Editor
        {...{ html, handle, onChange, onFiles }}
        label="Text"
        hasFocus={false}
        tools={<button type="button">More</button>}
      />
    </TooltipProvider>,
  );
  return {
    handle,
    onChange,
    onFiles,
    user: userEvent.setup(),
    last: () => onChange.mock.lastCall?.[0],
  };
}

describe('the editor', () => {
  it('shows a letter, and nothing that does not belong in one', () => {
    start(
      '<p onclick="x()">Hi <b>you</b></p><script>x()</script><div class="runova_signature"><p>Sam</p></div>',
    );
    const text = screen.getByRole('textbox', { name: 'Text' });
    expect(text.innerHTML).not.toMatch(/script|onclick/);
    expect(text.querySelector('strong')).toHaveTextContent('you');
    expect(text.querySelector('.runova_signature')).toHaveTextContent('Sam');
  });

  it('makes lists, quotes and links', async () => {
    const { user, last } = start();
    await user.click(screen.getByRole('button', { name: 'Bullets' }));
    expect(last()).toContain('<ul><li><p>Hello there</p></li></ul>');
    expect(screen.getByRole('button', { name: 'Bullets' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Remove the formatting' }));
    expect(last()).toMatch(/^<p>Hello there<\/p>/);

    await user.click(screen.getByRole('button', { name: 'Link' }));
    const form = within(await screen.findByRole('form', { name: 'Link' }));
    await user.type(form.getByLabelText('Address of the link'), 'runovahq.com{Enter}');
    await waitFor(() => expect(last()).toContain('href="https://runovahq.com"'));
    expect(last()).toContain('>runovahq.com</a>');
  });

  it.each(['Bold', 'Italic', 'Underline', 'Strike through', 'Numbers', 'Quote', 'Code'])(
    'has a button for %s',
    async (name) => {
      const { user } = start();
      const button = screen.getByRole('button', { name });
      await user.click(button);
      expect(button).toHaveAttribute('aria-pressed', 'true');
    },
  );

  it('leaves the keys that send a letter to the composer', () => {
    const { onChange } = start();
    const text = screen.getByRole('textbox', { name: 'Text' });
    fireEvent.keyDown(text, { key: 'Enter', ctrlKey: true });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(text, { key: 'Enter' });
    expect(onChange).toHaveBeenCalled();
  });

  it('takes a picture and another text from outside', async () => {
    const { handle, last } = start();
    act(() => handle.current?.addPicture('/a/1?inline=true', 'A cat'));
    await waitFor(() => expect(last()).toContain('src="/a/1?inline=true" alt="A cat"'));
    act(() => handle.current?.replace('<p>Other</p>'));
    expect(screen.getByRole('textbox', { name: 'Text' })).toHaveTextContent('Other');
  });

  it('hands pasted pictures over, and those that were chosen', async () => {
    const { onFiles, user } = start();
    const cat = new File(['x'], 'cat.png', { type: 'image/png' });
    const text = screen.getByRole('textbox', { name: 'Text' });
    fireEvent.paste(text, {
      clipboardData: { files: [cat], types: ['Files'], getData: () => '', items: [] },
    });
    expect(onFiles).toHaveBeenCalledWith([cat], true);
    await user.upload(
      document.querySelector('input[type=file]') as HTMLInputElement,
      new File(['x'], 'dog.png', { type: 'image/png' }),
    );
    expect(onFiles).toHaveBeenCalledTimes(2);
  });
});
