import type { DomainDto, MailAddressDto, PersonDto, ProviderListDto } from '../api/types';

/** Things of a mail server, for tests. */
export const aDomain = (change: Partial<DomainDto> = {}): DomainDto => ({
  id: 'd1',
  name: 'example.com',
  receiving: 'ready',
  problem: null,
  checkedAt: null,
  sending: 'ready',
  sendingProblem: null,
  sendingCheckedAt: null,
  providerId: 'p1',
  catchAllPersonId: null,
  createdAt: 0,
  ...change,
});

export const aPerson = (change: Partial<PersonDto> = {}): PersonDto => ({
  id: 'kim',
  email: 'kim@example.com',
  displayName: 'Kim',
  role: 'user',
  domainIds: [],
  addresses: ['kim@example.com'],
  createdAt: 0,
  lastSeenAt: null,
  disabledAt: null,
  mustChangePassword: false,
  twoFactorEnabled: false,
  usedBytes: 0,
  quotaBytes: 5 * 1024 ** 3,
  canChange: true,
  ...change,
});

export const anAddress = (change: Partial<MailAddressDto> = {}): MailAddressDto => ({
  id: 'a1',
  address: 'hello@example.com',
  domainId: 'd1',
  people: [{ id: 'kim', email: 'kim@example.com', displayName: 'Kim' }],
  createdAt: 0,
  ...change,
});

export const someProviders = (change: Partial<ProviderListDto> = {}): ProviderListDto => ({
  providers: [
    { id: 'p1', kind: 'resend', isDefault: true, createdAt: 0, problem: null, hookProblem: null },
  ],
  kinds: [
    {
      kind: 'resend',
      name: 'Resend',
      keyPage: 'https://resend.com/api-keys',
      rights: 'Full access',
    },
    {
      kind: 'brevo',
      name: 'Brevo',
      keyPage: 'https://app.brevo.com/settings/keys/api',
      rights: 'An API key',
    },
  ],
  ...change,
});
