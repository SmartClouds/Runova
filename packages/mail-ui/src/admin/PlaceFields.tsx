import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import type { PlaceDto, PlaceRequest } from '../api/types';
import { Field } from '../parts/Field';

export type Place = Required<{ [name in keyof PlaceRequest]: string }>;
export const PLACE_FIELDS = [
  'endpoint',
  'region',
  'bucket',
  'folder',
  'accessKey',
  'secretKey',
] as const;

export const emptyPlace = (known?: PlaceDto | null): Place => ({
  endpoint: known?.endpoint ?? '',
  region: known?.region ?? '',
  bucket: known?.bucket ?? '',
  folder: known?.folder ?? '',
  accessKey: known?.accessKey ?? '',
  secretKey: '',
});

/** A bucket at any store that speaks S3. Used for backups, and for restoring from one. */
export function PlaceFields({
  place,
  onChange,
  errors,
  keepsKey = false,
}: {
  place: Place;
  onChange: (place: Place) => void;
  errors: { [name in keyof Place]?: string };
  /** The server has a secret key for this place, and an empty field keeps it. */
  keepsKey?: boolean;
}) {
  const text = (name: keyof Place, label: string, hint?: string, placeholder?: string) => (
    <Field label={label} hint={hint} error={errors[name]}>
      {(control) => (
        <Input
          {...control}
          value={place[name]}
          onChange={(event) => onChange({ ...place, [name]: event.target.value })}
          placeholder={placeholder}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
        />
      )}
    </Field>
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        {text(
          'endpoint',
          'Address of the store',
          'Cloudflare R2, Backblaze B2, Hetzner, Wasabi, Amazon S3 and others work.',
          'https://s3.eu-central-1.amazonaws.com',
        )}
      </div>
      {text('bucket', 'Bucket')}
      {text('region', 'Region', 'Cloudflare R2 calls it auto.', 'us-east-1')}
      {text('accessKey', 'Access key')}
      <Field
        label="Secret key"
        hint={keepsKey ? 'Leave it empty to keep the one that is there.' : undefined}
        error={errors.secretKey}
      >
        {(control) => (
          <SecretInput
            {...control}
            value={place.secretKey}
            onChange={(secretKey) => onChange({ ...place, secretKey })}
          />
        )}
      </Field>
      <div className="sm:col-span-2">
        {text('folder', 'Folder in the bucket', 'Leave it empty for the bucket itself.')}
      </div>
    </div>
  );
}
