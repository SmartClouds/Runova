// Written by scripts/mail-api-types.mjs from the mail server's OpenAPI snapshot. Do not edit.

export interface AccountDto {
  id: string;
  email: string;
  displayName: string;
  role: string;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  createdAt: number;
}

export interface ActionRequest {
  action?: string | null;
  messageIds?: string[] | null;
  threadIds?: string[] | null;
  folderId?: string | null;
  labelId?: string | null;
  inFolderId?: string | null;
}

export interface ActionResultDto {
  changed: number;
  messages: ChangedMessageDto[];
}

export interface AddressDto {
  hostname: string;
  url: string;
  state: string;
  problem: string | null;
}

export interface AddressPeopleRequest {
  personIds?: string[] | null;
}

export interface AddressPersonDto {
  id: string;
  email: string;
  displayName: string;
}

export interface AddressRequest {
  hostname?: string | null;
  replace?: string[] | null;
}

export interface AuditEventDto {
  id: number;
  at: number;
  actor: string | null;
  action: string;
  target: string | null;
  parameters: string | null;
  result: string;
}

export interface AuditPageDto {
  items: AuditEventDto[];
  next: number | null;
}

export interface AvailableDomainDto {
  name: string;
  active: boolean;
}

export interface BackupDto {
  name: string;
  at: number;
  size: number;
  here: boolean;
  there: boolean;
}

export interface BackupsDto {
  place: PlaceDto | null;
  placeProblem: string | null;
  running: RunningDto | null;
  keyShownAt: number | null;
  lastRunAt: number | null;
  lastCompleteAt: number | null;
  lastProblem: string | null;
  items: BackupDto[];
}

export interface CatchAllRequest {
  personId?: string | null;
}

export interface ChangePasswordRequest {
  currentPassword?: string | null;
  newPassword?: string | null;
}

export interface ChangedMessageDto {
  id: string;
  folderId: string;
}

export interface ChangesDto {
  next: string;
  more: boolean;
  folders: FolderDto[];
  labels: LabelDto[];
  messages: MessageSummaryDto[];
  deleted: string[];
}

export interface CheckDto {
  id: string;
  domain: string | null;
  state: string;
  detail: string;
  canRepair: boolean;
}

export interface CloudflareRightDto {
  id: string;
  label: string;
  purpose: string;
  group: string;
}

export interface CloudflareStatusDto {
  connected: boolean;
  tokenPage: string;
  rights: CloudflareRightDto[];
  address: AddressDto | null;
}

export interface CloudflareTokenRequest {
  token?: string | null;
}

export interface ConfirmTwoFactorRequest {
  code?: string | null;
}

export interface CopyFilesRequest {
  messageId: string;
  picturesOnly: boolean;
}

export interface DayDto {
  day: string;
  received: number;
  spam: number;
  refused: number;
  sent: number;
  bounced: number;
}

export interface DeliveryDto {
  address: string;
  state: string;
  detail: string | null;
  at: number;
}

export interface DoctorDto {
  checks: CheckDto[];
}

export interface DomainDto {
  id: string;
  name: string;
  receiving: string;
  problem: string | null;
  checkedAt: number | null;
  sending: string;
  sendingProblem: string | null;
  sendingCheckedAt: number | null;
  providerId: string | null;
  catchAllPersonId: string | null;
  createdAt: number;
}

export interface DomainListDto {
  domains: DomainDto[];
  available: AvailableDomainDto[];
  problem: string | null;
}

export interface DomainRequest {
  name?: string | null;
  replace?: string[] | null;
}

export interface DomainSendingRequest {
  providerId?: string | null;
  replace?: string[] | null;
}

export interface DraftDto {
  id: string;
  version: number;
  threadId: string;
  from: Person;
  to: Person[];
  cc: Person[];
  bcc: Person[];
  subject: string;
  html: string;
  answersId: string | null;
  isForward: boolean;
  files: DraftFileDto[];
  savedAt: number;
  sendState: string;
  sendAt: number | null;
  sendProblem: string | null;
}

export interface DraftFileDto {
  index: number;
  fileName: string;
  contentType: string;
  size: number;
  contentId: string | null;
  inline: boolean;
}

export interface DraftRequest {
  version: number;
  from?: string | null;
  to?: Person[] | null;
  cc?: Person[] | null;
  bcc?: Person[] | null;
  subject?: string | null;
  html?: string | null;
  answersId?: string | null;
  isForward: boolean;
}

export interface FindBackupsRequest {
  code?: string | null;
  place?: PlaceRequest | null;
}

export interface FolderDto {
  id: string;
  kind: string;
  name: string;
  parentId: string | null;
  position: number;
  total: number;
  unread: number;
}

export interface FolderRequest {
  name?: string | null;
  parentId?: string | null;
}

export interface HealthDto {
  status: string;
  version: string;
  setupRequired: boolean;
}

export interface IdentityDto {
  addressId: string;
  address: string;
  name: string;
  signature: string;
  isDefault: boolean;
}

export interface IdentityRequest {
  name?: string | null;
  signature?: string | null;
  isDefault: boolean;
}

export interface LabelDto {
  id: string;
  name: string;
  color: string;
}

export interface LabelRequest {
  name?: string | null;
  color?: string | null;
}

export interface MailAddressDto {
  id: string;
  address: string;
  domainId: string;
  people: AddressPersonDto[];
  createdAt: number;
}

export interface MailAddressPageDto {
  items: MailAddressDto[];
  next: string | null;
  total: number;
}

export interface MailLogDto {
  id: number;
  at: number;
  direction: string;
  from: string;
  to: string;
  size: number;
  result: string;
  detail: string | null;
}

export interface MailLogPageDto {
  items: MailLogDto[];
  next: number | null;
}

export interface MailboxDto {
  revision: number;
  usedBytes: number;
  quotaBytes: number;
  folders: FolderDto[];
  labels: LabelDto[];
}

export interface MessageDto {
  summary: MessageSummaryDto;
  messageId: string | null;
  cc: Person[];
  bcc: Person[];
  replyTo: Person[];
  senderCheck: string | null;
  text: string | null;
  html: string | null;
  hasRemoteImages: boolean;
  attachments: ReadAttachment[];
  deliveries: DeliveryDto[];
}

export interface MessageSummaryDto {
  id: string;
  threadId: string;
  folderId: string;
  from: Person;
  to: Person[];
  subject: string;
  snippet: string;
  sentAt: number | null;
  receivedAt: number;
  size: number;
  isRead: boolean;
  isStarred: boolean;
  hasAttachments: boolean;
  spamReasons: string[];
  isAnswered: boolean;
  sendState: string | null;
  sendAt: number | null;
  sendProblem: string | null;
  labelIds: string[];
}

export interface NewAddressRequest {
  address?: string | null;
  personIds?: string[] | null;
}

export interface NewPasswordDto {
  password: string;
}

export interface NewPersonDto {
  person: PersonDto;
  password: string;
}

export interface NewPersonRequest {
  email?: string | null;
  displayName?: string | null;
  role?: string | null;
  quotaBytes?: number | null;
  domainIds?: string[] | null;
}

export interface PeoplePageDto {
  items: PersonDto[];
  next: string | null;
  total: number;
}

export interface Person {
  name: string | null;
  address: string;
}

export interface PersonDto {
  id: string;
  email: string;
  displayName: string;
  role: string;
  domainIds: string[];
  addresses: string[];
  createdAt: number;
  lastSeenAt: number | null;
  disabledAt: number | null;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  usedBytes: number;
  quotaBytes: number | null;
  canChange: boolean;
}

export interface PersonRequest {
  email?: string | null;
  displayName?: string | null;
  role?: string | null;
  disabled: boolean;
  quotaBytes?: number | null;
  domainIds?: string[] | null;
}

export interface PhonePushDto {
  serverId: string | null;
  subscriptionId: string | null;
}

export interface PlaceDto {
  endpoint: string;
  region: string;
  bucket: string;
  folder: string;
  accessKey: string;
}

export interface PlaceRequest {
  endpoint?: string | null;
  region?: string | null;
  bucket?: string | null;
  folder?: string | null;
  accessKey?: string | null;
  secretKey?: string | null;
}

export interface ProviderDto {
  id: string;
  kind: string;
  isDefault: boolean;
  createdAt: number;
  problem: string | null;
  hookProblem: string | null;
}

export interface ProviderKindDto {
  kind: string;
  name: string;
  keyPage: string;
  rights: string;
}

export interface ProviderListDto {
  providers: ProviderDto[];
  kinds: ProviderKindDto[];
}

export interface ProviderRequest {
  kind?: string | null;
  key?: string | null;
}

export interface PushKeyRequest {
  key?: string | null;
}

export interface PushStatusDto {
  connected: boolean;
  serverId: string | null;
  connectedAt: number | null;
  sentAt: number | null;
  phones: number;
  problem: string | null;
  keysPage: string;
}

export interface ReadAttachment {
  index: number;
  fileName: string;
  contentType: string;
  size: number;
  contentId: string | null;
  inline: boolean;
}

export interface RecoveryCodesDto {
  recoveryCodes: string[];
}

export interface RecoveryKeyDto {
  key: string;
}

export interface RefreshRequest {
  refreshToken?: string | null;
}

export interface RenameFolderRequest {
  name?: string | null;
}

export interface RestoreRequest {
  code?: string | null;
  place?: PlaceRequest | null;
  key?: string | null;
  name?: string | null;
  allowMissing: boolean;
}

export interface RestoreStateDto {
  step: string;
  done: number;
  total: number;
  missing: number;
  problem: string | null;
  isReady: boolean;
}

export interface RuleDto {
  id: string;
  name: string;
  fromContains: string | null;
  toContains: string | null;
  subjectContains: string | null;
  hasAttachment: boolean | null;
  moveToFolderId: string | null;
  addLabelId: string | null;
  markRead: boolean;
  star: boolean;
}

export interface RuleRequest {
  name?: string | null;
  fromContains?: string | null;
  toContains?: string | null;
  subjectContains?: string | null;
  hasAttachment?: boolean | null;
  moveToFolderId?: string | null;
  addLabelId?: string | null;
  markRead: boolean;
  star: boolean;
}

export interface RunningDto {
  step: string;
  done: number;
  total: number;
}

export interface SendRequest {
  version: number;
  at?: number | null;
  undoSeconds: number;
}

export interface SendStateDto {
  id: string;
  sendState: string;
  sendAt: number | null;
}

export interface SenderDto {
  id: string;
  sender: string;
  allow: boolean;
}

export interface SenderRequest {
  sender?: string | null;
  allow: boolean;
}

export interface SessionDto {
  id: string;
  client: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
}

export interface SetupRequest {
  code?: string | null;
  email?: string | null;
  displayName?: string | null;
  password?: string | null;
}

export interface SignInRequest {
  email?: string | null;
  password?: string | null;
  code?: string | null;
  recoveryCode?: string | null;
  remember: boolean;
}

export interface StatusDto {
  version: string;
  startedAt: number;
  people: number;
  domains: number;
  addresses: number;
  databaseBytes: number;
  mailBytes: number;
  freeBytes: number | null;
  waiting: number;
  days: DayDto[];
}

export interface StepUpRequest {
  password?: string | null;
  code?: string | null;
  recoveryCode?: string | null;
}

export interface SubscriptionRequest {
  id?: string | null;
}

export interface ThreadDto {
  id: string;
  subject: string;
  snippet: string;
  people: Person[];
  to: Person[];
  count: number;
  unread: number;
  receivedAt: number;
  isStarred: boolean;
  hasAttachments: boolean;
  sendState: string | null;
  labelIds: string[];
}

export interface ThreadPageDto {
  items: ThreadDto[];
  next: string | null;
}

export interface TokenRequest {
  email?: string | null;
  password?: string | null;
  code?: string | null;
  recoveryCode?: string | null;
  client?: string | null;
  deviceName?: string | null;
}

export interface TokensDto {
  accessToken: string;
  expiresAt: number;
  refreshToken: string;
  account: AccountDto;
}

export interface TwoFactorSetupDto {
  key: string;
  uri: string;
}

export interface UpdateAccountRequest {
  displayName?: string | null;
}

export interface UpdateDto {
  current: string;
  latest: string | null;
  notes: string | null;
  isNewer: boolean;
  checkedAt: number | null;
  problem: string | null;
  installedBy: string | null;
}

export interface WarningDto {
  at: number;
  level: string;
  source: string;
  message: string;
  error: string | null;
}
