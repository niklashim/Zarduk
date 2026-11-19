const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|$)/g,
  /\b(?:sk-[a-zA-Z0-9_-]{24,}|gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[a-zA-Z0-9_]{30,}|AKIA[0-9A-Z]{16})\b/g,
  /\b(password|api[_-]?key|access[_-]?token|secret[_-]?key)\s*[:=]\s*["']?([^\s"'`,;]{12,})/gi,
];
export function redactSecrets(value: string) {
  return patterns.reduce((s, p) => s.replace(p, "[REDACTED SECRET]"), value);
}
export function containsSecrets(value: string) {
  return redactSecrets(value) !== value;
}
export const secretPath = (name: string) =>
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.ssh|\.aws|\.kube|\.npmrc|credentials(?:\.[^/]*)?|secrets?(?:\.[^/]*)?)(?:\/|$)|\.(?:pem|key|p12|pfx)$/i.test(
    name,
  );
