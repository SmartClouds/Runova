import type { GithubOwner } from '@shared/apiTypes';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Building, UserRound } from '@/components/icons';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';

const PICTURE_FRESH_MS = 60 * 60_000;
const MISSING_RETRY_MS = 10_000;

/**
 * The picture of a GitHub account, next to its name in a list. People are round and organizations
 * are square, as on GitHub. Without a picture, or until it is there, a default icon stands in.
 */
export function GithubOwnerAvatar({
  owner,
  className,
}: {
  owner: GithubOwner;
  className?: string;
}): React.JSX.Element {
  const { data: picture } = useQuery({
    queryKey: queryKeys.githubAvatar(owner.login),
    queryFn: () => window.runova.git.githubAvatar(owner.login),
    // A missing picture is often just a dropped connection, so it is asked for again when the list
    // opens and every now and then while it is shown.
    staleTime: (query) => (query.state.data ? PICTURE_FRESH_MS : 0),
    refetchInterval: (query) => (query.state.data ? false : MISSING_RETRY_MS),
    gcTime: PICTURE_FRESH_MS,
    meta: { silentLoading: true },
  });
  const [broken, setBroken] = useState<string | null>(null);
  const frame = cn(
    'size-5 shrink-0 ring-1 ring-foreground/10',
    owner.type === 'organization' ? 'rounded-[5px]' : 'rounded-full',
    className,
  );

  if (picture && picture !== broken) {
    return (
      // The name is right beside it, so the picture says nothing to a screen reader.
      <img
        src={picture}
        alt=""
        draggable={false}
        onError={() => setBroken(picture)}
        className={cn(frame, 'bg-foreground/[0.06] object-cover')}
      />
    );
  }
  const Icon = owner.type === 'organization' ? Building : UserRound;
  return (
    <span
      aria-hidden
      data-default-avatar={owner.type}
      className={cn(
        frame,
        'flex items-center justify-center bg-foreground/[0.06] text-muted-foreground',
      )}
    >
      <Icon className="size-3" />
    </span>
  );
}
