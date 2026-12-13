import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SignIn } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { errorText } from '@/hooks/useAccount';

/** Opens the browser to sign this computer in, and waits for it. */
export function SignInButton({ label = 'Sign in' }: { label?: string }): React.JSX.Element {
  const client = useQueryClient();
  const signIn = useMutation({
    mutationFn: () => window.runova.account.signIn(),
    onSuccess: () => {
      void client.invalidateQueries();
      toast.success('Signed in. This computer is syncing now.');
    },
    onError: (error) => toast.error(errorText(error)),
  });
  return (
    <Button shape="pill" onClick={() => signIn.mutate()} disabled={signIn.isPending}>
      <SignIn />
      {signIn.isPending ? 'Waiting for the browser…' : label}
    </Button>
  );
}
