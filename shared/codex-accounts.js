export const LOCAL_CODEX_ACCOUNT = 'local';
export const CODEX_LOGIN_TOPIC = 'codex.login';
export const CODEX_ACCOUNTS_CHANGED = 'codex/accounts/changed';
export const CODEX_ACCOUNT_COLORS = [
  { id: 'blue', label: '蓝色' },
  { id: 'teal', label: '青色' },
  { id: 'violet', label: '紫色' },
  { id: 'amber', label: '橙色' },
  { id: 'rose', label: '玫红' },
  { id: 'slate', label: '灰蓝' },
];
export const ACCOUNT_ID = /^[a-f0-9-]{36}$/;

export function codexLoginTopic(id) { return `${CODEX_LOGIN_TOPIC}.l${id}`; }

export function codexThreadId(accountId, threadId) {
  return accountId === LOCAL_CODEX_ACCOUNT ? threadId : `cx:${accountId}:${threadId}`;
}

export function splitCodexThreadId(threadId) {
  const match = typeof threadId === 'string' && /^cx:([a-f0-9-]{36}):(.+)$/.exec(threadId);
  return match ? { accountId: match[1], threadId: match[2] } : { accountId: LOCAL_CODEX_ACCOUNT, threadId };
}
