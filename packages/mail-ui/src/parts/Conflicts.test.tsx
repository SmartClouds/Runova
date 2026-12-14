import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FakeMail, Refusal, show } from '../testing/mail';
import { useReplacing } from './Conflicts';
import { useChange } from './mail';

function Add() {
  const { replacing, dialog } = useReplacing();
  const add = useChange(
    (client) => replacing((replace) => client.post('/admin/domains', { name: 'a.com', replace })),
    { done: 'Added.' },
  );
  return (
    <>
      <button type="button" onClick={() => add.mutate()}>
        Add
      </button>
      {dialog}
    </>
  );
}

const asks = (...kinds: string[]) =>
  new Refusal(409, 'in-use', 'Something is there.', {
    conflicts: kinds.map((kind) => ({ kind, details: [`${kind}.example.net`] })),
  });

it('replaces only what somebody said yes to', async () => {
  const mail = new FakeMail({
    'POST /admin/domains': ({ json }: { json?: unknown }) => {
      const { replace } = json as { replace: string[] };
      return !replace.includes('mx') ? asks('mx') : !replace.includes('rules') ? asks('rules') : {};
    },
  });
  const { user } = show(<Add />, mail);

  await user.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByText('mx.example.net')).toBeVisible();
  expect(screen.getByText(/goes to another service now/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Replace it' }));
  expect(await screen.findByText('rules.example.net')).toBeVisible();
  expect(mail.sent('POST /admin/domains').at(-1)).toEqual({ name: 'a.com', replace: ['mx'] });
  await user.click(screen.getByRole('button', { name: 'Replace it' }));

  expect(await screen.findByText('Added.')).toBeInTheDocument();
  expect(mail.sent('POST /admin/domains').at(-1)).toEqual({
    name: 'a.com',
    replace: ['mx', 'rules'],
  });
});

it('leaves everything as it is after a no', async () => {
  const mail = new FakeMail({ 'POST /admin/domains': asks('mx') });
  const { user } = show(<Add />, mail);

  await user.click(screen.getByRole('button', { name: 'Add' }));
  await user.click(await screen.findByRole('button', { name: 'Leave it as it is' }));

  expect(mail.sent('POST /admin/domains')).toHaveLength(1);
  expect(screen.queryByText('Something is there.')).not.toBeInTheDocument();
});
